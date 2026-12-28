import { BOARD_SIZE } from "../engine/constants";
import type { TilePlacement } from "../types/game";

/** Tiles down before the word's direction is clear. */
const MIN_PLACED = 2;

/**
 * The square ("x,y") a word being placed continues on: the first empty one
 * after its first tile, reading right or down past tiles already played. A gap
 * comes before the end of the word. Null until two tiles share a row or
 * column, or when the line runs off the board.
 */
export function nextSquare(
  board: Record<string, unknown>,
  placed: TilePlacement[],
): string | null {
  if (placed.length < MIN_PLACED) return null;
  const across = placed.every((p) => p.y === placed[0].y);
  if (!across && !placed.every((p) => p.x === placed[0].x)) return null;

  const taken = new Set(placed.map((p) => `${p.x},${p.y}`));
  let x = Math.min(...placed.map((p) => p.x));
  let y = Math.min(...placed.map((p) => p.y));
  while (x < BOARD_SIZE && y < BOARD_SIZE) {
    const coord = `${x},${y}`;
    if (!taken.has(coord) && !board[coord]) return coord;
    if (across) x++;
    else y++;
  }
  return null;
}
