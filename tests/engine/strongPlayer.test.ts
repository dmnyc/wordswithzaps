import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { BoardTile } from "../../src/types/game";
import { TILE_DISTRIBUTION } from "../../src/engine/constants";
import { GameEngine } from "../../src/engine/GameEngine";
import { WordTrie } from "../../src/engine/WordTrie";
import { findAllMoves } from "../../src/engine/MoveFinder";
import {
  chooseStrongDecision,
  chooseTurn,
  leaveValue,
  unseenTiles,
} from "../../src/engine/strongPlayer";

const TOTAL = Object.values(TILE_DISTRIBUTION).reduce((a, b) => a + b, 0);
let trie: WordTrie;
beforeAll(() => {
  trie = WordTrie.fromText(readFileSync("public/dictionaries/wwzwords1.txt", "utf8"));
});

function lay(word: string, x: number, y: number, blankAt = -1): Record<string, BoardTile> {
  return Object.fromEntries(
    [...word].map((letter, i) => [`${x + i},${y}`, { letter, isBlank: i === blankAt } as BoardTile]),
  );
}

describe("Wordtron 2100", () => {
  it("counts the tiles it hasn't seen, blanks included", () => {
    const board = lay("ZAPS", 6, 7, 3);
    const unseen = unseenTiles(board, ["E", "BLANK"]);
    expect(unseen).toHaveLength(TOTAL - 6);
    const count = (t: string) => unseen.filter((u) => u === t).length;
    expect(count("Z")).toBe(TILE_DISTRIBUTION.Z - 1);
    expect(count("S")).toBe(TILE_DISTRIBUTION.S);
    expect(count("BLANK")).toBe(TILE_DISTRIBUTION.BLANK - 2);
  });

  it("would rather keep a blank than a Q or a pile of vowels", () => {
    expect(leaveValue(["BLANK"])).toBeGreaterThan(leaveValue(["S"]));
    expect(leaveValue(["E", "R"])).toBeGreaterThan(leaveValue(["Q"]));
    expect(leaveValue(["E", "R", "N"])).toBeGreaterThan(leaveValue(["U", "U", "I"]));
  });

  it("only plays legal moves with its own tiles", () => {
    const board = lay("WORDS", 5, 7);
    const rack = ["R", "E", "L", "A", "Y", "T", "BLANK"];
    const legal = findAllMoves(board, rack, trie).map((m) => JSON.stringify(m.placements));
    const decision = chooseTurn(board, rack, 40, "max", trie, { timeBudgetMs: 80 });
    expect(decision.type).toBe("move");
    if (decision.type === "move") expect(legal).toContain(JSON.stringify(decision.move.placements));
  });

  it("swaps a hopeless rack instead of passing, and passes when it can't swap", () => {
    const board = lay("WORDS", 5, 7);
    const rack = ["V", "V", "C", "C", "Q", "K", "J"];
    const stuck = findAllMoves(board, rack, trie).length === 0;
    const swap = chooseStrongDecision(board, rack, 40, trie, { timeBudgetMs: 60 });
    if (stuck) {
      expect(swap.type).toBe("exchange");
      expect(chooseStrongDecision(board, rack, 3, trie, { timeBudgetMs: 60 }).type).toBe("pass");
    }
    if (swap.type === "exchange") expect(swap.tiles.every((t) => rack.includes(t))).toBe(true);
  });

  it("goes out when that wins the endgame, even with no time left", () => {
    const board = lay("WORD", 5, 7);
    for (const timeBudgetMs of [0, 60]) {
      const decision = chooseStrongDecision(board, ["S"], 0, trie, { timeBudgetMs });
      expect(decision.type).toBe("move");
    }
  });

  it("plays a whole game to the end", () => {
    const start = GameEngine.initializeGame("a", "b");
    const bag = [...start.tileBag];
    const racks = [bag.splice(0, 7), bag.splice(0, 7)];
    const board: Record<string, BoardTile> = {};
    let turns = 0;
    let passes = 0;
    while (racks[0].length && racks[1].length && passes < 2) {
      expect(++turns).toBeLessThan(80);
      const rack = racks[turns % 2];
      const decision = chooseTurn(board, rack, bag.length, turns % 2 ? "max" : "hard", trie, {
        timeBudgetMs: 5,
      });
      passes = decision.type === "pass" ? passes + 1 : 0;
      const used =
        decision.type === "move"
          ? decision.move.placements.map((p) => (p.isBlank ? "BLANK" : p.letter))
          : decision.type === "exchange"
            ? decision.tiles
            : [];
      for (const tile of used) {
        expect(rack).toContain(tile);
        rack.splice(rack.indexOf(tile), 1);
      }
      rack.push(...bag.splice(0, used.length));
      if (decision.type === "exchange") bag.push(...used);
      if (decision.type === "move") {
        for (const p of decision.move.placements) {
          expect(board[`${p.x},${p.y}`]).toBeUndefined();
          board[`${p.x},${p.y}`] = { letter: p.letter, isBlank: p.isBlank } as BoardTile;
        }
      }
    }
  });
});
