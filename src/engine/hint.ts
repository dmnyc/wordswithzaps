import type { GameState } from "../types/game";
import type { FoundMove } from "./MoveFinder";
import { getDifficultyBand } from "./MoveFinder";

/** How a turn spent on "Suggest a square" is recorded in the game's history. */
export const HINT_WORD = "(HINT)";

/** An empty square to try, as "x,y"; null when no word fits. */
export type HintSquare = string | null;

/**
 * True on the turn after you asked for a hint: your last turn was the hint
 * and it has come back to you.
 */
export function isHintDue(state: GameState, player: string): boolean {
  if (state.meta.status !== "active" || state.turn.activePlayer !== player) return false;
  const mine = state.scoring.history.filter((h) => h.player === player);
  return mine[mine.length - 1]?.word === HINT_WORD;
}

/**
 * The square to suggest from every move that fits (sorted ascending by
 * score): one from a good word, not the best. The same board and rack always
 * give the same square, so a reload doesn't reveal another.
 */
export function pickHintSquare(
  sortedMoves: FoundMove[],
  board: GameState["board"],
): HintSquare {
  const band = getDifficultyBand(sortedMoves, "medium");
  const move = band[Math.floor(band.length / 2)];
  if (!move) return null;
  // Beside a tile already on the board: that's where the word joins it.
  const joins = move.placements.find(({ x, y }) =>
    [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => board[`${x + dx},${y + dy}`]),
  );
  const square = joins ?? move.placements[0];
  return `${square.x},${square.y}`;
}
