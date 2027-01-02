import type { GameState } from "../types/game";
import type { FoundMove } from "./MoveFinder";
import { getDifficultyBand } from "./MoveFinder";

/** How a turn spent on "Suggest a square" is recorded in the game's history. */
export const HINT_WORD = "(HINT)";

/** How many you may ask for in one game. Never two turns in a row, either. */
export const HINTS_PER_GAME = 3;

/** How many hints a player can still ask for in this game. */
export function hintsLeft(state: GameState, player: string): number {
  const used = state.scoring.history.filter(
    (h) => h.player === player && h.word === HINT_WORD,
  ).length;
  return Math.max(0, HINTS_PER_GAME - used);
}

/** What to do when no word fits. Swapping is out once the bag runs low. */
export const nothingFitsText = (canSwap: boolean): string =>
  canSwap ? "No word fits now. Try swapping tiles." : "No word fits now. You can pass your turn.";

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
 * Whether Pass should offer a hint instead: once a game, to someone who hasn't
 * passed or asked for one yet. There's no hint for an empty board.
 */
export function offersHintForPass(state: GameState, player: string): boolean {
  if (Object.keys(state.board).length === 0) return false;
  return !state.scoring.history.some(
    (h) => h.player === player && (h.word === HINT_WORD || h.word === "(PASS)"),
  );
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
