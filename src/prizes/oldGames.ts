/**
 * Counting games that finished before prize tiles existed. The lobby keeps
 * summaries of ended games and never opens them again, so their moves have to
 * be read once, from the relays.
 *
 * With the key in this browser that happens by itself. An extension or signer
 * app may ask about every game, so there it waits for the player's tap.
 */
import { fetchEvents, getDiscoveryRelayUrls } from "../nostr/client";
import { ENOUGH_ANSWERS } from "../nostr/relayAnswers";
import { readGameState } from "../nostr/gameStates";
import type { GameSummary } from "../nostr/games";
import { getUserGamesSnapshot, subscribeUserGames } from "../stores/userGamesStore";
import {
  getPrizeLedger,
  holdPrizePublish,
  isPrizeSyncBlocked,
  startPrizeLedger,
  subscribePrizeLedger,
  syncPrizeLedger,
} from "./prizeStore";

const FETCH_AT_ONCE = 50;
/** Two refusals in a row: the signer doesn't want this. */
const STOP_AFTER_FAILURES = 2;
const unreadableKey = (pubkey: string) => `wwz_uncountable_games_${pubkey}`;

export interface OldGames {
  /** Finished games not counted yet. 0 while that's unknown, or counted by itself. */
  waiting: number;
  /** While counting: how many are done, of how many. */
  progress: { done: number; total: number } | null;
  /** The last try stopped before the end. */
  stopped: boolean;
}

interface Run {
  pubkey: string;
  automatic: boolean;
  /** The ledger is loaded, so what's counted is known. */
  ready: boolean;
  /** Events tried this session, whether or not they could be read. */
  tried: Set<string>;
  counting: boolean;
  stops: (() => void)[];
}

const NOTHING: OldGames = { waiting: 0, progress: null, stopped: false };
let run: Run | null = null;
let snapshot: OldGames = NOTHING;
const listeners = new Set<() => void>();

export const getOldGames = (): OldGames => snapshot;

export function subscribeOldGames(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function show(next: OldGames): void {
  if (
    next.waiting === snapshot.waiting &&
    next.progress === snapshot.progress &&
    next.stopped === snapshot.stopped
  ) {
    return;
  }
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function loadUnreadable(pubkey: string): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(unreadableKey(pubkey)) ?? "[]");
    return Array.isArray(ids) ? (ids as string[]) : [];
  } catch {
    return [];
  }
}

function keepUnreadable(pubkey: string, ids: string[]): void {
  if (ids.length === 0) return;
  try {
    const all = new Set([...loadUnreadable(pubkey), ...ids]);
    localStorage.setItem(unreadableKey(pubkey), JSON.stringify([...all]));
  } catch {
    // Tried again next time.
  }
}

function uncounted(r: Run): GameSummary[] {
  const { games } = getUserGamesSnapshot();
  const counted = getPrizeLedger().games;
  const unreadable = new Set(loadUnreadable(r.pubkey));
  return games.filter(
    (g) =>
      (g.status === "completed" || g.status === "abandoned") &&
      g.opponentPubkey &&
      !counted[g.gameId]?.finish &&
      !unreadable.has(g.eventId) &&
      !r.tried.has(g.eventId),
  );
}

function update(r: Run): void {
  if (run !== r || r.counting || !r.ready) return;
  const waiting = uncounted(r).length;
  if (!r.automatic) {
    show({ ...snapshot, waiting, progress: null });
  } else if (waiting > 0 && !getUserGamesSnapshot().isLoading) {
    void count(r);
  }
}

async function count(r: Run): Promise<void> {
  if (run !== r || r.counting) return;
  r.counting = true;
  holdPrizePublish(true);
  let stopped = false;
  try {
    // Another device may have counted them already.
    if (!r.automatic && isPrizeSyncBlocked()) await syncPrizeLedger();
    const games = uncounted(r);
    const total = games.length;
    let done = 0;
    let read = 0;
    let failedInARow = 0;
    const failed: string[] = [];
    // Nothing more to get from these: the player isn't asked about them again.
    const settled: string[] = [];
    const showProgress = () => {
      if (run === r && !r.automatic) show({ waiting: total - done, progress: { done, total }, stopped: false });
    };
    showProgress();
    const relayUrls = await getDiscoveryRelayUrls([r.pubkey]);
    for (let i = 0; i < total && !stopped && run === r; i += FETCH_AT_ONCE) {
      const batch = games.slice(i, i + FETCH_AT_ONCE);
      let answered = 0;
      const events = await fetchEvents(
        { ids: batch.map((g) => g.eventId) },
        {
          relayUrls,
          timeoutMs: 8000,
          waitForAllRelays: true,
          graceAfterFirstAnswerMs: 2000,
          onAnswered: (urls) => (answered = urls.size),
        },
      );
      if (events.length === 0 && answered === 0) throw new Error("No relay answered");
      const byId = new Map(events.map((e) => [e.id, e]));
      for (const game of batch) {
        if (run !== r) return;
        const event = byId.get(game.eventId);
        if (!event) {
          r.tried.add(game.eventId);
          if (!r.automatic && answered >= ENOUGH_ANSWERS) settled.push(game.eventId);
        } else {
          try {
            await readGameState(event, r.pubkey, game.opponentPubkey);
            r.tried.add(game.eventId);
            if (!getPrizeLedger().games[game.gameId]?.finish) settled.push(game.eventId);
            read++;
            failedInARow = 0;
          } catch {
            failed.push(game.eventId);
            failedInARow++;
            if (!r.automatic && failedInARow >= STOP_AFTER_FAILURES) {
              stopped = true;
              break;
            }
          }
        }
        done++;
        showProgress();
        // Let the page draw between games.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    if (run !== r) return;
    keepUnreadable(r.pubkey, settled);
    // A signer that read others would have read these too, so they're broken.
    // Refusals at the end aren't: the player may still say yes.
    const broken = stopped ? failed.slice(0, -STOP_AFTER_FAILURES) : failed;
    if (r.automatic || read > 0) {
      keepUnreadable(r.pubkey, broken);
      broken.forEach((id) => r.tried.add(id));
    } else if (failed.length > 0) {
      stopped = true;
    }
  } catch (err) {
    console.warn("[Prizes] Couldn't count older games:", err);
    stopped = true;
  } finally {
    r.counting = false;
    if (run === r) {
      holdPrizePublish(false);
      // Automatic: the next change to the game list tries again.
      if (!r.automatic) {
        show({ waiting: uncounted(r).length, progress: null, stopped });
      }
    }
  }
}

/** The player tapped the button. */
export function countOldGames(): void {
  if (run && !run.automatic) void count(run);
}

/** Load the prize ledger, then count what it's missing. */
export async function startCounting(pubkey: string, keyIsHere: boolean): Promise<void> {
  stopCounting();
  const r: Run = {
    pubkey,
    automatic: keyIsHere,
    ready: false,
    tried: new Set(),
    counting: false,
    stops: [],
  };
  run = r;
  await startPrizeLedger(pubkey);
  if (run !== r) return;
  r.ready = true;
  r.stops.push(
    subscribeUserGames(() => update(r)),
    subscribePrizeLedger(() => update(r)),
  );
  update(r);
}

export function stopCounting(): void {
  if (run?.counting) holdPrizePublish(false);
  run?.stops.forEach((stop) => stop());
  run = null;
  show(NOTHING);
}
