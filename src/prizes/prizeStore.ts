/**
 * The player's prize tile ledger: tallied from every game state the app
 * decrypts, kept in localStorage, and synced to the player's relays as a
 * NIP-44 encrypted kind 30078 event so it follows them across devices.
 *
 * Relay copies merge as a union (see mergeLedgers), so a device that missed
 * games only ever gains. To keep signer prompts rare, the relay copy is only
 * published when a game ends or prize tiles change. Moves in active games
 * can always be recounted from the game itself.
 *
 * The relay copy is followed while the app is open, so a win on one device
 * shows up on the others. Each device remembers which copy it has already
 * merged and only asks the signer to decrypt one it hasn't seen. A copy it
 * couldn't read is never published over.
 *
 * Dev and preview builds count every game and sync under a separate key, so
 * prize tiles earned while testing never carry over to the real release.
 */

import type { GameState } from "../types/game";
import {
  createEvent,
  fetchOwnEvents,
  getCoreRelayUrls,
  getCurrentUser,
  mergeRelayUrls,
  publishEvent,
  signWithTimeout,
  subscribeToEvents,
} from "../nostr/client";
import { decryptMessage, encryptMessage, hasNip44Support } from "../nostr/encryption";
import { ENOUGH_ANSWERS } from "../nostr/relayAnswers";
import { signerConfirmed, signerSaidNo } from "../nostr/signerCheck";
import { DEFAULT_RELAYS } from "../types/nostr";
import {
  emptyLedger,
  mergeLedgers,
  resetComputerPlay,
  tallyGame,
  type GameSource,
  type PracticeDifficulty,
  type PrizeLedger,
} from "./ledger";
import { MAX_ENCODED_LEDGER, decodeLedger, encodeLedger } from "./ledgerCodec";
import { PRIZE_TILES_LAUNCH_AT, awardPrizes } from "./rules";

export const PRIZE_TEST_BUILD = import.meta.env.DEV || import.meta.env.VITE_VERCEL_ENV === "preview";

/** Test builds keep their own ledger, so nothing earned testing carries over. */
const KIND_APP_DATA = 30078;
const D_TAG = PRIZE_TEST_BUILD ? "wordswithzaps/prizes-dev" : "wordswithzaps/prizes";
const storageKey = (pubkey: string) =>
  `wwz_prize_ledger_${PRIZE_TEST_BUILD ? "dev_" : ""}${pubkey.toLowerCase()}`;
/** "_sync" came from versions whose tabs could erase wins, so it can't be trusted. */
const syncKey = (pubkey: string) => `${storageKey(pubkey)}_sync2`;
const PUBLISH_DEBOUNCE_MS = 3000;
/** Coming back to the app asks the relays again, at most this often. */
const RECHECK_MS = 30_000;
/** How many relay copies to recognize without decrypting them again. */
const MAX_KNOWN_COPIES = 50;

interface RelayCopy {
  id: string;
  createdAt: number;
  content: string;
}

/** Following the relay copy for one signed-in player. */
interface Follow {
  pubkey: string;
  /** The relays answered, so what they hold is known. */
  known: boolean;
  /** The newest relay copy this device hasn't merged. */
  unread: RelayCopy | null;
  /** The first check is over. Until then copies are only collected, to read just the newest. */
  collected: boolean;
  /** When the newest copy merged or sent was made. */
  copyAt: number;
  /** What this device last sent, to recognize it coming back. */
  sentContent: string | null;
  /** The signer didn't open a copy: wait for the player to ask. */
  blocked: boolean;
  reading: Promise<void> | null;
  checkedAt: number;
  stops: (() => void)[];
}

let _pubkey: string | null = null;
let _follow: Follow | null = null;
let _ledger: PrizeLedger = emptyLedger();
let _publishTimer: ReturnType<typeof setTimeout> | null = null;
let _publishing: Promise<void> | null = null;
let _publishAgain = false;
let _lastCreatedAt = 0;
/** Many games are being counted: send the result once, at the end. */
let _held = false;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      /* ignore */
    }
  });
}

export function getPrizeLedger(): PrizeLedger {
  return _ledger;
}

export function subscribePrizeLedger(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function loadLocal(pubkey: string): PrizeLedger {
  try {
    const raw = localStorage.getItem(storageKey(pubkey));
    if (!raw) return emptyLedger();
    const parsed = JSON.parse(raw) as PrizeLedger;
    return parsed?.v === 1 ? parsed : emptyLedger();
  } catch {
    return emptyLedger();
  }
}

function saveLocal(): boolean {
  if (!_pubkey) return false;
  try {
    localStorage.setItem(storageKey(_pubkey), JSON.stringify(_ledger));
    return true;
  } catch (err) {
    console.warn("[Prizes] Couldn't save the ledger locally:", err);
    return false;
  }
}

interface SyncRecord {
  /** The relay copy this device's ledger already includes. */
  mergedId?: string;
  /** Other copies it includes, read or sent. */
  known?: string[];
  /**
   * When the newest copy read here was made. Whoever sent that one had merged
   * the copies before it. A copy sent from here proves nothing of the kind:
   * the relays asked first may not have had the player's wins.
   */
  readAt?: number;
  /** Changes meant for the relays haven't reached them yet. */
  unsent?: boolean;
  /** The copy the player said no to opening, so each visit doesn't ask again. */
  refusedId?: string;
  /** They said no to sending. Asked again with the next result. */
  sendRefused?: boolean;
}

function loadSync(pubkey: string): SyncRecord {
  try {
    // Without the ledger itself, the record says nothing.
    if (!localStorage.getItem(storageKey(pubkey))) return {};
    return (JSON.parse(localStorage.getItem(syncKey(pubkey)) ?? "{}") as SyncRecord | null) ?? {};
  } catch {
    return {};
  }
}

function saveSync(pubkey: string, change: SyncRecord): void {
  try {
    localStorage.setItem(syncKey(pubkey), JSON.stringify({ ...loadSync(pubkey), ...change }));
  } catch {
    /* The next start decrypts the relay copy again. */
  }
}

const isKnown = (record: SyncRecord, id: string) =>
  !!id && (id === record.mergedId || !!record.known?.includes(id));

/** This device's ledger includes a copy. */
function rememberCopy(pubkey: string, id: string, change: SyncRecord = {}): void {
  const { mergedId, known = [] } = loadSync(pubkey);
  const ids = [...new Set([...known, ...(mergedId ? [mergedId] : []), id])];
  saveSync(pubkey, { mergedId: id, known: ids.slice(-MAX_KNOWN_COPIES), ...change });
}

/**
 * This ledger plus what's stored on the device. Another tab may have counted
 * games since this one loaded, and saving must never erase them.
 */
function withStored(ledger: PrizeLedger): PrizeLedger {
  return _pubkey ? mergeLedgers(ledger, loadLocal(_pubkey)) : ledger;
}

/** Pick up what another tab stored. */
function adoptStored(): void {
  const merged = withStored(_ledger);
  if (JSON.stringify(merged) === JSON.stringify(_ledger)) return;
  _ledger = merged;
  emit();
}

/** Swap in a new ledger, awarding any levels it reaches. */
function commit(next: PrizeLedger, { sync }: { sync: boolean }): string[] {
  const { ledger, awarded } = awardPrizes(withStored(next), Math.floor(Date.now() / 1000), PRIZE_TILES_LAUNCH_AT);
  _ledger = ledger;
  saveLocal();
  emit();
  if (sync || awarded.length > 0) schedulePublish();
  return awarded;
}

const isHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

function setBlocked(f: Follow, blocked: boolean): void {
  if (f.blocked === blocked) return;
  f.blocked = blocked;
  emit();
}

/** There's a relay copy the signer didn't open, so wins may be missing here. */
export function isPrizeSyncBlocked(): boolean {
  return _follow?.blocked ?? false;
}

/** Take note of a relay copy, if it's news to this device. */
function noteCopy(f: Follow, copy: RelayCopy): void {
  f.known = true;
  _lastCreatedAt = Math.max(_lastCreatedAt, copy.createdAt);
  const record = loadSync(f.pubkey);
  const readAt = record.readAt ?? 0;
  if (copy.content === f.sentContent || isKnown(record, copy.id)) {
    f.copyAt = Math.max(f.copyAt, copy.createdAt);
    // Perhaps merged by another tab.
    adoptStored();
    if (f.unread && (isKnown(record, f.unread.id) || f.unread.createdAt < readAt)) f.unread = null;
    if (!f.unread) setBlocked(f, false);
    return;
  }
  // A relay that's behind.
  if (copy.createdAt < Math.max(readAt, f.unread?.createdAt ?? 0)) return;
  f.unread = copy;
}

/** Ask the relays for their newest copy. */
async function checkRelays(f: Follow): Promise<void> {
  f.checkedAt = Date.now();
  let answered = 0;
  const events = await fetchOwnEvents(
    f.pubkey,
    { kinds: [KIND_APP_DATA], "#d": [D_TAG] },
    { onAnswered: (urls) => (answered = urls.size) },
  );
  if (_follow !== f) return;
  const latest = events.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
  if (latest) {
    noteCopy(f, { id: latest.id, createdAt: latest.created_at ?? 0, content: latest.content });
  } else if (answered >= ENOUGH_ANSWERS) {
    f.known = true;
  }
}

/** Whether a relay copy lacks anything of ours besides moves in active games. */
function lacksResults(remote: PrizeLedger, merged: PrizeLedger): boolean {
  const results = (l: PrizeLedger) =>
    JSON.stringify({ ...l, games: Object.fromEntries(Object.entries(l.games).filter(([, g]) => g.finish)) });
  return results(mergeLedgers(remote, merged)) !== results(remote);
}

async function readCopy(f: Follow, copy: RelayCopy, asked: boolean): Promise<void> {
  const allowed = asked || (await signerConfirmed(f.pubkey));
  if (_follow !== f) return;
  if (!allowed) {
    setBlocked(f, true);
    return;
  }
  if (!hasNip44Support()) return;
  try {
    const remote = await decodeLedger(await decryptMessage(f.pubkey, copy.content));
    if (!remote) throw new Error("The relay ledger couldn't be read; leaving it alone");
    if (_follow !== f) return;
    // Older than what the relays hold by now, which may lack what it has.
    const newest = copy.createdAt < f.copyAt ? _ledger : remote;
    f.copyAt = Math.max(f.copyAt, copy.createdAt);
    if (f.unread === copy) f.unread = null;
    const merged = mergeLedgers(_ledger, remote);
    commit(merged, { sync: lacksResults(newest, merged) });
    if (saveLocal()) {
      const readAt = Math.max(loadSync(f.pubkey).readAt ?? 0, copy.createdAt);
      rememberCopy(f.pubkey, copy.id, { readAt });
    }
    setBlocked(f, false);
  } catch (err) {
    console.warn("[Prizes] Couldn't read the relay ledger:", err);
    if (signerSaidNo(err)) saveSync(f.pubkey, { refusedId: copy.id });
    if (_follow === f) setBlocked(f, true);
  }
}

/**
 * Merge the unread relay copy, one at a time. Waits while the app is in the
 * background, and after the signer said no until the player asks.
 */
async function readUnread(f: Follow, asked = false): Promise<void> {
  while (f.reading) await f.reading;
  const copy = f.unread;
  if (_follow !== f || !copy || (!asked && (f.blocked || isHidden()))) return;
  const record = loadSync(f.pubkey);
  if (isKnown(record, copy.id)) {
    // Another tab read it first.
    noteCopy(f, copy);
    return;
  }
  if (!asked && copy.id && record.refusedId === copy.id) {
    setBlocked(f, true);
    return;
  }
  f.reading = readCopy(f, copy, asked).finally(() => {
    f.reading = null;
  });
  await f.reading;
  // A newer copy came in meanwhile.
  if (f.unread && f.unread !== copy) await readUnread(f);
}

/** Follow the relay copy for wins on other devices. */
function followRelays(f: Follow): void {
  const { unsubscribe } = subscribeToEvents(
    { kinds: [KIND_APP_DATA], authors: [f.pubkey], "#d": [D_TAG] },
    (event) => {
      if (_follow !== f) return;
      noteCopy(f, { id: event.id, createdAt: event.created_at ?? 0, content: event.content });
      if (f.collected) void readUnread(f);
    },
    undefined,
    { relayUrls: mergeRelayUrls(getCoreRelayUrls(), DEFAULT_RELAYS) },
  );
  f.stops.push(unsubscribe);
  if (typeof window !== "undefined") {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== storageKey(f.pubkey)) return;
      adoptStored();
      // A tab still on an older version can save without what others counted.
      const stored = loadLocal(f.pubkey);
      if (JSON.stringify(mergeLedgers(stored, _ledger)) !== JSON.stringify(stored)) saveLocal();
    };
    window.addEventListener("storage", onStorage);
    f.stops.push(() => window.removeEventListener("storage", onStorage));
  }
  if (typeof document === "undefined") return;
  // A phone drops its connections in the background, so ask again on return.
  const onVisible = () => {
    if (isHidden()) return;
    const recheck = !f.known || Date.now() - f.checkedAt >= RECHECK_MS;
    void (recheck ? checkRelays(f) : Promise.resolve())
      .then(() => readUnread(f))
      .then(() => sendMissing(f))
      .catch((err) => console.warn("[Prizes] Couldn't check the relays:", err));
  };
  document.addEventListener("visibilitychange", onVisible);
  f.stops.push(() => document.removeEventListener("visibilitychange", onVisible));
}

/** Once everything the relays hold is merged, send what they don't have. */
function sendMissing(f: Follow): void {
  if (_follow !== f || !f.known || f.unread || loadSync(f.pubkey).sendRefused) return;
  const none = f.copyAt === 0 && Object.keys(_ledger.games).length > 0;
  if (none || loadSync(f.pubkey).unsent) schedulePublish();
}

/** The player asked to sync, so the signer may be asked again. */
export async function syncPrizeLedger(): Promise<void> {
  const f = _follow;
  if (!f) return;
  try {
    await checkRelays(f);
    await readUnread(f, true);
    saveSync(f.pubkey, { sendRefused: false });
    sendMissing(f);
  } catch (err) {
    console.warn("[Prizes] Couldn't sync the ledger:", err);
  }
}

async function publishNow(): Promise<void> {
  const pubkey = _pubkey;
  const f = _follow;
  if (!pubkey || !f || getCurrentUser()?.pubkey !== pubkey || !hasNip44Support()) return;
  if (!(await signerConfirmed(pubkey)) || _follow !== f) return;
  // Never replace a copy that hasn't been merged: it may hold other wins.
  // Merging it later sends whatever it lacks.
  if (!f.known) await checkRelays(f);
  await readUnread(f);
  if (_follow !== f || !f.known || f.unread) return;
  adoptStored();
  const encoded = await encodeLedger(_ledger);
  if (encoded.length > MAX_ENCODED_LEDGER) {
    console.warn("[Prizes] The ledger is too big to encrypt; keeping it on this device only.");
    return;
  }
  /** What the player said no to isn't asked again on the next visit. */
  const ask = async <T>(request: Promise<T>): Promise<T> => {
    try {
      return await request;
    } catch (err) {
      if (signerSaidNo(err)) saveSync(pubkey, { sendRefused: true });
      throw err;
    }
  };
  const content = await ask(encryptMessage(pubkey, encoded));
  if (_follow !== f || f.unread) return;
  const event = createEvent(KIND_APP_DATA, content, [
    ["d", D_TAG],
    ["encryption", "nip44"],
  ]);
  // Strictly newer than any copy seen, so relays never keep an older one.
  event.created_at = Math.max(Math.floor(Date.now() / 1000), _lastCreatedAt + 1);
  _lastCreatedAt = event.created_at;
  f.sentContent = content;
  await ask(signWithTimeout(event));
  await publishEvent(event);
  f.copyAt = Math.max(f.copyAt, event.created_at);
  // A change made while this was going out has its own publish waiting.
  const changedSince = _pubkey === pubkey && (_publishTimer !== null || _publishAgain);
  rememberCopy(pubkey, event.id, changedSince ? {} : { unsent: false });
}

function schedulePublish(): void {
  if (_pubkey) saveSync(_pubkey, { unsent: true, sendRefused: false });
  if (_publishTimer) clearTimeout(_publishTimer);
  _publishTimer = null;
  if (_held) return;
  _publishTimer = setTimeout(() => {
    _publishTimer = null;
    if (_publishing) {
      _publishAgain = true;
      return;
    }
    _publishing = publishNow()
      .catch((err) => console.warn("[Prizes] Couldn't sync the ledger:", err))
      .finally(() => {
        _publishing = null;
        if (_publishAgain) {
          _publishAgain = false;
          schedulePublish();
        }
      });
  }, PUBLISH_DEBOUNCE_MS);
}

/** Hold publishing while many games are counted, then send them together. */
export function holdPrizePublish(held: boolean): void {
  _held = held;
  if (held || !_pubkey) return;
  const { unsent, sendRefused } = loadSync(_pubkey);
  if (unsent && !sendRefused) schedulePublish();
}

/**
 * Load the player's ledger from this device, then merge in the relay copy.
 * Publishes the merged ledger when this device had something the relays
 * didn't.
 */
export async function startPrizeLedger(pubkey: string): Promise<void> {
  if (_pubkey === pubkey) return;
  stopPrizeLedger();
  _pubkey = pubkey;
  _ledger = loadLocal(pubkey);
  emit();
  const f: Follow = {
    pubkey,
    known: false,
    unread: null,
    collected: false,
    copyAt: 0,
    sentContent: null,
    blocked: false,
    reading: null,
    checkedAt: 0,
    stops: [],
  };
  _follow = f;
  try {
    followRelays(f);
    await checkRelays(f);
    f.collected = true;
    await readUnread(f);
    if (_follow !== f || f.unread) return;
    commit(_ledger, { sync: false });
    sendMissing(f);
  } catch (err) {
    console.warn("[Prizes] Couldn't load the relay ledger:", err);
  } finally {
    f.collected = true;
  }
}

export function stopPrizeLedger(): void {
  _follow?.stops.forEach((stop) => stop());
  _follow = null;
  if (_publishTimer) {
    clearTimeout(_publishTimer);
    _publishTimer = null;
  }
  _held = false;
  _pubkey = null;
  _ledger = emptyLedger();
  emit();
}

/**
 * Tally a decrypted game state into the ledger. Call it for every state the
 * app sees, received or published: turns already counted are skipped.
 * Returns prize IDs earned by this update.
 */
export function recordGameState(
  state: GameState,
  options: { createdAt?: number; source?: GameSource; difficulty?: PracticeDifficulty } = {},
): string[] {
  const me = _pubkey;
  const gameId = state?.meta?.gameId;
  if (!me || !gameId) return [];
  const players = [state.meta.playerOne, state.meta.playerTwo].map((p) => p?.toLowerCase());
  if (!players.includes(me.toLowerCase())) return [];

  const prev = _ledger.games[gameId];
  const next = tallyGame(prev, {
    state,
    me,
    source: options.source ?? "people",
    difficulty: options.difficulty,
    endedAt: options.createdAt,
  });
  if (next === prev || JSON.stringify(next) === JSON.stringify(prev)) return [];
  const justEnded = !!next.finish && !prev?.finish;
  return commit({ ..._ledger, games: { ..._ledger.games, [gameId]: next } }, { sync: justEnded });
}

/** Forget the player's computer wins, on all their devices. */
export function resetComputerWins(): void {
  if (!_pubkey) return;
  commit(resetComputerPlay(_ledger, Math.floor(Date.now() / 1000)), { sync: true });
}

/** The player has seen these newly earned prize tiles. */
export function markPrizesSeen(ids: string[]): void {
  const unseen = _ledger.unseen.filter((id) => !ids.includes(id));
  if (unseen.length === _ledger.unseen.length) return;
  commit({ ..._ledger, unseen }, { sync: true });
}

/** These prize IDs went out in a Gamestr score event. */
export function markPrizesSent(ids: string[]): void {
  const sent = [...new Set([..._ledger.sent, ...ids])];
  if (sent.length === _ledger.sent.length) return;
  commit({ ..._ledger, sent }, { sync: true });
}
