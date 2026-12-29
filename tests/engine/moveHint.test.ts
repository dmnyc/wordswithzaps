import { beforeAll, expect, it } from "vitest";
import { validateMove } from "../../src/engine/Board";
import { getDictionary } from "../../src/engine/Dictionary";

const row = (word: string, x: number, y: number) =>
  [...word].map((letter, i) => ({ letter, x: x + i, y }));
const NINE = { "5,7": "N", "6,7": "I", "7,7": "N", "8,7": "E" };

beforeAll(() => getDictionary().loadFromText("NINE\nNINES\n"));

it.each([
  ["Cover the center square", {}, row("NINE", 0, 0)],
  ["NIEN isn't a playable word", {}, row("NIEN", 5, 7)],
  ["NIENNIENNIEN isn't playable", {}, row("NIENNIENNIEN", 2, 7)],
  ["Connect to a tile on the board", NINE, row("NINE", 0, 0)],
  ["Fill the gap between your tiles", {}, [...row("N", 7, 7), ...row("E", 9, 7)]],
  ["Keep your tiles in one line", {}, [...row("N", 7, 7), ...row("E", 8, 8)]],
])("says %s", (hint, board, tiles) => {
  expect(validateMove(board, tiles)).toMatchObject({ valid: false, hint });
});

it("says nothing when the move is fine", () => {
  expect(validateMove({}, row("NINE", 5, 7)).hint).toBeUndefined();
  expect(validateMove(NINE, row("S", 9, 7))).toMatchObject({ valid: true });
});
