/**
 * How a zap relates to your games, for its label in the bell and the wallet:
 *
 * - "game": the zap request names a game (an `a` tag, sent by the app since
 *   v1.9.0). Certain, and it can link to the game.
 * - "opponent": no game tag, but it's from (or to) someone you've played.
 *   Probably game-related, but it could be a zap on one of their posts, so
 *   the label claims no more than that.
 * - "other": everything else, a plain zap.
 */
import { loadCachedGames, type GameSummary } from "../nostr/games";

export type ZapKind = "game" | "opponent" | "other";

export function zapKindOf(
  zap: { gameId?: string; pubkey?: string },
  opponents: ReadonlySet<string>,
): ZapKind {
  if (zap.gameId) return "game";
  if (zap.pubkey && opponents.has(zap.pubkey)) return "opponent";
  return "other";
}

/** Everyone you've played: from `games`, or the lobby's saved list on this device. */
export function opponentsOf(
  myPubkey: string | undefined,
  games: Pick<GameSummary, "opponentPubkey" | "players">[] = myPubkey ? loadCachedGames(myPubkey) : [],
): Set<string> {
  const out = new Set<string>();
  if (!myPubkey) return out;
  for (const game of games) {
    if (game.opponentPubkey && game.opponentPubkey !== myPubkey) out.add(game.opponentPubkey);
    for (const p of game.players ?? []) if (p && p !== myPubkey) out.add(p);
  }
  return out;
}
