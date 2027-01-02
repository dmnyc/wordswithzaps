import { describe, expect, it } from "vitest";
import { HINTS_PER_GAME, hintsLeft, isHintDue, nothingFitsText, offersHintForPass, pickHintSquare } from "../../src/engine/hint";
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

describe("the limit on hints", () => {
  const start = GameEngine.initializeGame("me", "them");
  /** A turn each: mine is a hint or a swap, theirs a swap. */
  const round = (state: typeof start, hint: boolean) => {
    const swap = (s: typeof start, who: string) =>
      GameEngine.exchangeTiles(s, ["A"], ["A"], who, "").state;
    return swap(hint ? GameEngine.applyHint(state, "me", "") : swap(state, "me"), "them");
  };

  it("allows three per game, counted for each player", () => {
    let state = start;
    for (let left = HINTS_PER_GAME; left > 0; left--) {
      expect(hintsLeft(state, "me")).toBe(left);
      state = round(round(state, true), false);
    }
    expect(hintsLeft(state, "me")).toBe(0);
    expect(hintsLeft(state, "them")).toBe(HINTS_PER_GAME);
    expect(() => GameEngine.applyHint(state, "me", "")).toThrow("used all your hints");
  });

  it("refuses two turns in a row", () => {
    const state = round(start, true);
    expect(() => GameEngine.applyHint(state, "me", "")).toThrow("two turns in a row");
    expect(() => GameEngine.applyHint(round(state, false), "me", "")).not.toThrow();
  });
});

describe("offering a hint to someone about to pass", () => {
  const start = { ...GameEngine.initializeGame("me", "them"), board };

  it("happens until you pass or ask for one", () => {
    expect(offersHintForPass(start, "me")).toBe(true);
    const passed = GameEngine.applyPass(start, "me", "");
    expect(offersHintForPass(passed, "me")).toBe(false);
    expect(offersHintForPass(passed, "them")).toBe(true);
    expect(offersHintForPass(GameEngine.applyHint(start, "me", ""), "me")).toBe(false);
  });

  it("waits for a word on the board", () => {
    expect(offersHintForPass({ ...start, board: {} }, "me")).toBe(false);
  });
});

describe("when no word fits", () => {
  it("suggests swapping only while tiles can be swapped", () => {
    expect(nothingFitsText(true)).toContain("swapping");
    expect(nothingFitsText(false)).not.toMatch(/swap/i);
    expect(nothingFitsText(false)).toContain("pass");
  });
});
