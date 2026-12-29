/**
 * Carries the player's computer game across browsers and devices.
 *
 * Asking the player's signer to approve every turn would ruin the game, so the
 * account gets one random sync key. It's stored encrypted to the player in
 * their own kind 30078 event, which takes one approval, ever. The key itself
 * then encrypts and signs the game after each turn without asking anyone, and
 * the game's event says nothing about whose it is.
 *
 * The newest copy of the game wins (see isNewerSession). Test builds sync under
 * their own names, like the prize ledger.
 */

import { NDKPrivateKeySigner, type NDKEvent } from "@nostr-dev-kit/ndk";
import { hexToBytes } from "@noble/hashes/utils";
import { generateSecretKey, getPublicKey, nip44 } from "nostr-tools";
import {
  createEvent,
  fetchOwnEvents,
  getCoreRelayUrls,
  getCurrentUser,
  mergeRelayUrls,
  publishEvent,
  subscribeToEvents,
} from "../nostr/client";
import { decryptMessage, encryptMessage, hasNip44Support } from "../nostr/encryption";
import { ENOUGH_ANSWERS } from "../nostr/relayAnswers";
import { signerConfirmed } from "../nostr/signerCheck";
import { PRIZE_TEST_BUILD, recordGameState } from "../prizes/prizeStore";
import { DEFAULT_RELAYS } from "../types/nostr";
import { MAX_PACKED_LENGTH, packJson, unpackJson } from "../utils/packedJson";
import {
  isNewerSession,
  loadPracticeSession,
  parsePracticeSession,
  savePracticeSession,
  subscribePracticeSession,
  type PracticeSessionData,
} from "./practiceStore";

const KIND_APP_DATA = 30078;
const SUFFIX = PRIZE_TEST_BUILD ? "-dev" : "";
const KEY_D_TAG = `wordswithzaps/computer-key${SUFFIX}`;
const GAME_D_TAG = `wordswithzaps/computer-game${SUFFIX}`;
const storageKey = (pubkey: string) =>
  `wwz_practice_sync_${PRIZE_TEST_BUILD ? "dev_" : ""}${pubkey.toLowerCase()}`;
const PUBLISH_DEBOUNCE_MS = 400;
/** Go ahead without the relays' copy if none of them answers by then. */
const FIRST_ANSWER_MS = 8000;

interface SyncKey {
  /** The event it came from, so it's only ever decrypted once per browser. */
  eventId: string;
  secret: string;
}

interface Sync {
  pubkey: string;
  key: SyncKey | null;
  /** The relays' copy is known (or there's none), so it's safe to replace. */
  ready: boolean;
  remote: PracticeSessionData | null;
  lastCreatedAt: number;
  keyCreatedAt: number;
  /** The signer said no, or can't: stay on this browser until the next start. */
  keyFailed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  publishing: boolean;
  stops: (() => void)[];
}

let _sync: Sync | null = null;
/**
 * Count a finished game toward prize tiles, wherever it was played. The prize
 * ledger normally has it already, and counts each game once.
 */
function countFinished(session: PracticeSessionData | null): void {
  if (!session || session.state.meta.status === "active") return;
  recordGameState(session.state, {
    source: "practice",
    difficulty: session.difficulty,
    // Only games with an end time count.
    createdAt: Math.floor((session.updatedAt ?? Date.now()) / 1000),
  });
}

const isCurrent = (s: Sync) => _sync === s && getCurrentUser()?.pubkey === s.pubkey;

function loadKey(pubkey: string): SyncKey | null {
  try {
    const key = JSON.parse(localStorage.getItem(storageKey(pubkey)) ?? "null") as SyncKey | null;
    return key && /^[0-9a-f]{64}$/.test(key.secret) ? key : null;
  } catch {
    return null;
  }
}

function keepKey(s: Sync, key: SyncKey): void {
  s.key = key;
  try {
    localStorage.setItem(storageKey(s.pubkey), JSON.stringify(key));
  } catch {
    /* The next start decrypts it again. */
  }
}

/** The account's key from the relays; false when they couldn't be asked. */
async function findKey(s: Sync): Promise<boolean> {
  let answered = 0;
  const events = await fetchOwnEvents(
    s.pubkey,
    { kinds: [KIND_APP_DATA], "#d": [KEY_D_TAG] },
    { onAnswered: (urls) => (answered = urls.size) },
  );
  if (!isCurrent(s)) return false;
  const latest = events.sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
  if (!latest) return answered >= ENOUGH_ANSWERS;
  s.keyCreatedAt = latest.created_at ?? 0;
  if (latest.id === s.key?.eventId) return true;
  const secret = await decryptMessage(s.pubkey, latest.content);
  if (!isCurrent(s)) return false;
  if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error("The sync key couldn't be read");
  keepKey(s, { eventId: latest.id, secret });
  return true;
}

/** The account's first synced game: make its key. The one time the signer is asked. */
async function makeKey(s: Sync): Promise<void> {
  const secret = Array.from(generateSecretKey(), (b) => b.toString(16).padStart(2, "0")).join("");
  const event = createEvent(KIND_APP_DATA, await encryptMessage(s.pubkey, secret), [
    ["d", KEY_D_TAG],
    ["encryption", "nip44"],
  ]);
  event.created_at = Math.max(Math.floor(Date.now() / 1000), s.keyCreatedAt + 1);
  if (!isCurrent(s)) return;
  await publishEvent(event);
  if (isCurrent(s)) keepKey(s, { eventId: event.id, secret });
}

function conversationKey(secret: string): Uint8Array {
  const bytes = hexToBytes(secret);
  return nip44.v2.utils.getConversationKey(bytes, getPublicKey(bytes));
}

async function receive(s: Sync, event: NDKEvent): Promise<void> {
  if (!s.key) return;
  let session: PracticeSessionData | null = null;
  try {
    session = parsePracticeSession(
      await unpackJson(nip44.v2.decrypt(event.content, conversationKey(s.key.secret))),
    );
  } catch (err) {
    console.warn("[Practice] Couldn't read the synced game:", err);
  }
  if (!isCurrent(s) || !session || session.state.meta.playerOne !== s.pubkey) return;
  countFinished(session);
  const createdAt = event.created_at ?? 0;
  if (createdAt >= s.lastCreatedAt) {
    s.lastCreatedAt = createdAt;
    s.remote = session;
  } else if (!isNewerSession(session, s.remote)) {
    // A relay that's behind. (If its game is further along, it's taken below
    // and sent out again, since `remote` stays as it was.)
    return;
  }
  const local = loadPracticeSession(s.pubkey);
  if (isNewerSession(session, local)) {
    // Whether the game is open is up to each browser.
    const sameGame = local?.state.meta.gameId === session.state.meta.gameId;
    savePracticeSession(s.pubkey, {
      ...session,
      inGame: sameGame && Boolean(local?.inGame) && session.state.meta.status === "active",
    });
  }
}

/** The local game, if the relays should have it. */
function gameToSend(s: Sync, leaving = false): PracticeSessionData | null {
  const local = loadPracticeSession(s.pubkey);
  // A game nobody has played in yet can stay here.
  if (!local || local.state.turn.index === 0) return null;
  if (!isNewerSession(local, s.remote)) return null;
  // The computer answers in a moment, and then both turns go out at once.
  const active = local.state.meta.status === "active";
  if (active && !leaving && local.state.turn.activePlayer !== s.pubkey) return null;
  // An old finished game isn't news to anyone.
  if (!active && !s.remote) return null;
  return local;
}

async function publishGame(s: Sync, leaving: boolean): Promise<void> {
  if (!s.ready || s.publishing || s.keyFailed || !isCurrent(s)) return;
  if (!gameToSend(s, leaving)) return;
  s.publishing = true;
  let sent = false;
  try {
    if (!s.key) {
      try {
        await makeKey(s);
      } catch (err) {
        s.keyFailed = true;
        throw err;
      }
      if (!isCurrent(s) || !s.key) return;
      listen(s);
    }
    const game = gameToSend(s, leaving);
    if (!game) return;
    const { secret } = s.key as SyncKey;
    const packed = await packJson({ ...game, inGame: false });
    if (packed.length > MAX_PACKED_LENGTH) throw new Error("The game is too big to encrypt");
    const event = createEvent(KIND_APP_DATA, nip44.v2.encrypt(packed, conversationKey(secret)), [
      ["d", GAME_D_TAG],
      ["encryption", "nip44"],
    ]);
    // Strictly newer than any copy seen, so relays never keep an older one.
    event.created_at = Math.max(Math.floor(Date.now() / 1000), s.lastCreatedAt + 1);
    s.lastCreatedAt = event.created_at;
    await publishEvent(event, { signer: new NDKPrivateKeySigner(secret) });
    if (!s.remote || isNewerSession(game, s.remote)) s.remote = game;
    sent = true;
  } catch (err) {
    console.warn("[Practice] Couldn't sync the game:", err);
  } finally {
    s.publishing = false;
    // A turn played while that was going out. After a failure, the next turn
    // tries again instead.
    if (sent) schedulePublish(s);
  }
}

function schedulePublish(s: Sync): void {
  if (_sync !== s || !gameToSend(s)) return;
  if (s.timer) clearTimeout(s.timer);
  s.timer = setTimeout(() => {
    s.timer = null;
    void publishGame(s, false);
  }, PUBLISH_DEBOUNCE_MS);
}

/** Read the relays' copy, then follow it for turns played elsewhere. */
function listen(s: Sync): void {
  if (!s.key) return;
  let reading = Promise.resolve();
  const { unsubscribe } = subscribeToEvents(
    {
      kinds: [KIND_APP_DATA],
      authors: [getPublicKey(hexToBytes(s.key.secret))],
      "#d": [GAME_D_TAG],
    },
    (event) => {
      reading = reading.then(() => receive(s, event));
    },
    () => void reading.then(() => becomeReady(s)),
    { relayUrls: mergeRelayUrls(getCoreRelayUrls(), DEFAULT_RELAYS) },
  );
  const timer = setTimeout(() => becomeReady(s), FIRST_ANSWER_MS);
  s.stops.push(unsubscribe, () => clearTimeout(timer));
}

function becomeReady(s: Sync): void {
  if (s.ready || _sync !== s) return;
  s.ready = true;
  schedulePublish(s);
}

export async function startPracticeSync(pubkey: string): Promise<void> {
  if (_sync?.pubkey === pubkey) return;
  stopPracticeSync();
  countFinished(loadPracticeSession(pubkey));
  const s: Sync = {
    pubkey,
    key: loadKey(pubkey),
    ready: false,
    remote: null,
    lastCreatedAt: 0,
    keyCreatedAt: 0,
    keyFailed: false,
    timer: null,
    publishing: false,
    stops: [],
  };
  _sync = s;
  s.stops.push(subscribePracticeSession(() => schedulePublish(s)));
  if (typeof document !== "undefined") {
    // Putting the phone away right after a turn: don't wait for the computer's.
    const onHide = () => {
      if (document.visibilityState === "hidden") void publishGame(s, true);
    };
    document.addEventListener("visibilitychange", onHide);
    s.stops.push(() => document.removeEventListener("visibilitychange", onHide));
  }
  try {
    if (!(await signerConfirmed(pubkey)) || !isCurrent(s) || !hasNip44Support()) return;
    const known = await findKey(s);
    if (!isCurrent(s)) return;
    if (s.key) listen(s);
    else if (known) becomeReady(s);
  } catch (err) {
    console.warn("[Practice] Couldn't start syncing the game:", err);
  }
}

export function stopPracticeSync(): void {
  const s = _sync;
  _sync = null;
  if (!s) return;
  if (s.timer) clearTimeout(s.timer);
  s.stops.forEach((stop) => stop());
}
