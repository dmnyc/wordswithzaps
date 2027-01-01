import { fetchGamePlayers, loadCachedGames } from "../nostr/games";

/**
 * Who you play in a game that isn't in your list. Without an opponent it's not
 * yours, or when its players aren't known either, it wasn't found.
 */
export async function findMyOpponent(
  gameId: string,
  me: string,
  hintPubkey?: string,
): Promise<{ players: string[] | null; opponent: string | null }> {
  const found = await fetchGamePlayers(gameId, hintPubkey).catch(() => null);
  const players = found?.players.length
    ? found.players
    : loadCachedGames(me).find((g) => g.gameId === gameId)?.players;
  if (!players?.length) return { players: null, opponent: null };
  const opponent = players.includes(me) ? players.find((p) => p !== me) : undefined;
  return { players, opponent: opponent ?? null };
}
