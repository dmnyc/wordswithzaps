/**
 * Games each account has opened in this browser, so the lobby can point out
 * new ones. Playing a move anywhere also counts as having seen a game.
 */
import type { GameSummary } from "../nostr/games";

const PREFIX = "wwz_opened_games_";
const MAX = 300;
const listeners = new Set<() => void>();
const NONE: ReadonlySet<string> = new Set();

let held: { key: string; raw: string | null; ids: ReadonlySet<string> } | null = null;

function parse(raw: string | null): string[] {
  try {
    const saved: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(saved) ? saved.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/** The same set until it changes, for useSyncExternalStore. */
export function getOpenedGames(pubkey: string | undefined): ReadonlySet<string> {
  if (!pubkey) return NONE;
  const key = PREFIX + pubkey;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    // storage blocked
  }
  if (held?.key !== key || held.raw !== raw) held = { key, raw, ids: new Set(parse(raw)) };
  return held.ids;
}

export function markGameOpened(pubkey: string, gameId: string): void {
  const opened = getOpenedGames(pubkey);
  if (opened.has(gameId)) return;
  try {
    localStorage.setItem(PREFIX + pubkey, JSON.stringify([...opened, gameId].slice(-MAX)));
  } catch {
    return;
  }
  listeners.forEach((l) => l());
}

export function subscribeOpenedGames(listener: () => void): () => void {
  const fromOtherTab = (e: StorageEvent) => {
    if (!e.key || e.key.startsWith(PREFIX)) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", fromOtherTab);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", fromOtherTab);
  };
}

/** Someone else started this game and you haven't opened it or played in it. */
export function isNewGame(
  game: Pick<GameSummary, "gameId" | "status" | "turnIndex" | "playerTwo">,
  me: string | undefined,
  opened: ReadonlySet<string>,
): boolean {
  return (
    Boolean(me) &&
    game.playerTwo === me &&
    game.status === "active" &&
    game.turnIndex !== undefined &&
    game.turnIndex < 2 &&
    !opened.has(game.gameId)
  );
}
