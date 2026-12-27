import { describe, expect, it } from "vitest";
import { isHintDue, pickHintSquare } from "../../src/engine/hint";
import { GameEngine } from "../../src/engine/GameEngine";
import { findAllMoves } from "../../src/engine/MoveFinder";
import { WordTrie } from "../../src/engine/WordTrie";

const trie = WordTrie.fromWords(["CAT", "CATS", "SAT", "AT", "TA", "AS", "TAS"]);
const board = { "6,7": "C", "7,7": "A", "8,7": "T" };

describe("the suggested square", () => {
  it("is an empty square beside a tile, where a word fits", () => {
    const moves = findAllMoves(board, ["S", "A", "T"], trie);
    const square = pickHintSquare(moves, board);
    expect(square).not.toBeNull();
    expect(board).not.toHaveProperty(square!);
    expect(moves.some((m) => m.placements.some((p) => `${p.x},${p.y}` === square))).toBe(true);
    const [x, y] = square!.split(",").map(Number);
    const beside = [`${x + 1},${y}`, `${x - 1},${y}`, `${x},${y + 1}`, `${x},${y - 1}`];
    expect(beside.some((c) => c in board)).toBe(true);
  });

  it("stays the same however the rack is ordered", () => {
    const pick = (rack: string[]) => pickHintSquare(findAllMoves(board, rack, trie), board);
    expect(pick(["T", "S", "A"])).toBe(pick(["A", "T", "S"]));
  });

  it("is null when nothing fits", () => {
    expect(pickHintSquare(findAllMoves(board, ["Q"], trie), board)).toBeNull();
  });
});

describe("isHintDue", () => {
  const start = GameEngine.initializeGame("me", "them");

  it("holds for one turn, once the turn is back", () => {
    const asked = GameEngine.applyHint(start, "me", "");
    expect(isHintDue(asked, "me")).toBe(false);
    const back = GameEngine.applyPass(asked, "them", "");
    expect(isHintDue(back, "me")).toBe(true);
    expect(isHintDue(back, "them")).toBe(false);
    const played = GameEngine.applyPass(GameEngine.applyPass(back, "me", ""), "them", "");
    expect(isHintDue(played, "me")).toBe(false);
  });
});
