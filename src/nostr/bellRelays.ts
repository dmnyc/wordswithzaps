/**
 * Which extra relays the bell listens on to hear from the people you're playing.
 *
 * The app sends its posts to the other player's relays, but other Nostr apps
 * don't always. A reply written in one may only be on its author's own relays.
 */
import { normalizeRelayUrl } from "./client";
import type { GameSummary } from "./games";

const MAX_OPPONENTS = 12;
/** A post usually reaches all of its author's relays, so two are plenty. */
const RELAYS_EACH = 2;
/** Every extra relay is another open connection. */
const MAX_EXTRA_RELAYS = 6;

/** The people played most recently, newest first. */
export function recentOpponents(games: GameSummary[], me: string, since: number): string[] {
  const out = new Set<string>();
  for (const game of [...games].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (out.size >= MAX_OPPONENTS) break;
    if (game.updatedAt < since && game.status !== "active") continue;
    if (game.opponentPubkey && game.opponentPubkey !== me) out.add(game.opponentPubkey);
  }
  return [...out];
}

/** The fewest relays that hear from everyone, given the ones already listened to. */
export function extraRelaysFor(writeRelays: string[][], listening: Iterable<string>): string[] {
  const heard = new Set([...listening].map(normalizeRelayUrl));
  const extra: string[] = [];
  for (const list of writeRelays) {
    const theirs = [...new Set(list.map(normalizeRelayUrl))];
    let missing = RELAYS_EACH - theirs.filter((url) => heard.has(url)).length;
    for (const url of theirs) {
      if (missing <= 0 || extra.length >= MAX_EXTRA_RELAYS) break;
      if (heard.has(url)) continue;
      heard.add(url);
      extra.push(url);
      missing--;
    }
  }
  return extra;
}
