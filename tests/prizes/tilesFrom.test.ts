import { describe, expect, it } from "vitest";
import { emptyLedger, type LedgerGame, type PrizeLedger } from "../../src/prizes/ledger";
import { awardPrizes, tilesFrom } from "../../src/prizes/rules";

const game = (opponent: string, best: number): LedgerGame => ({
  source: "people",
  opponent,
  moves: {},
  passOrSwapTurns: [],
  finish: "played-out",
  outcome: "lost",
  endedAt: 1_700_000_000,
  totals: { moves: 9, sevens: 0, best, corners: 0, words: {}, passOrSwaps: 1 },
});
const ledger = (games: Record<string, LedgerGame>): PrizeLedger =>
  awardPrizes({ ...emptyLedger(), games }, 1_700_000_100).ledger;

const wordsmith = { family: "wordsmith" as const, level: 1 };
const challenger = { family: "challenger" as const, level: 1 };
const big = { family: "big-if-true" as const, level: 4 };

describe("where several new tiles came from", () => {
  it("one game that earned them all", () => {
    expect(tilesFrom(ledger({ last: game("a", 85) }), [wordsmith, challenger, big], "last")).toBe("game");
  });

  it("earlier games, when they're every tile the player has", () => {
    const l = ledger({ old: game("a", 85), last: game("b", 34) });
    expect(tilesFrom(l, [wordsmith, challenger, big], "last")).toBe("all");
  });

  it("earlier games, when the player has other tiles too", () => {
    const l = ledger({ old: game("a", 85), last: game("b", 34) });
    expect(tilesFrom(l, [wordsmith, big], "last")).toBe("more");
  });

  it("a level this game reached is its own, even with lower levels before it", () => {
    const l = ledger({ old: game("a", 45), last: game("b", 85) });
    expect(tilesFrom(l, [big], "last")).toBe("game");
  });
});
