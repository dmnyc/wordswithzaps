import { describe, expect, it } from "vitest";
import { emptyLedger, type LedgerGame, type PrizeLedger } from "../../src/prizes/ledger";
import { computerTries, countComputerGames, nthTry, prizeTries, triesLabel } from "../../src/prizes/tries";
import { prizesCardAlt, prizesShareText } from "../../src/utils/prizeCard";

const game = (endedAt: number, outcome: LedgerGame["outcome"], more: Partial<LedgerGame> = {}): LedgerGame => ({
  source: "practice",
  difficulty: "hard",
  moves: {},
  passOrSwapTurns: [],
  finish: "played-out",
  outcome,
  endedAt,
  ...more,
});
const ledger = (games: LedgerGame[], more: Partial<PrizeLedger> = {}): PrizeLedger => ({
  ...emptyLedger(),
  games: Object.fromEntries(games.map((g, i) => [`g${i}`, g])),
  ...more,
});

describe("tries against the computer", () => {
  it("counts losses, ties and the first win, in the order they ended", () => {
    const l = ledger([game(40, "won"), game(10, "lost"), game(30, "tied"), game(20, "lost"), game(50, "lost"), game(60, "won")]);
    expect(computerTries(l, "hard")).toEqual({ tries: 4, beaten: true });
  });

  it("leaves out forfeits, open games, other levels and games against people", () => {
    const l = ledger([
      game(10, "lost"),
      game(20, "lost", { finish: "resigned" }),
      game(30, undefined, { finish: undefined, endedAt: undefined }),
      game(40, "won", { difficulty: "easy" }),
      game(50, "won", { source: "people", difficulty: undefined }),
    ]);
    expect(computerTries(l, "hard")).toEqual({ tries: 1, beaten: false });
    expect(computerTries(l, "max")).toEqual({ tries: 0, beaten: false });
  });

  it("starts over after a reset", () => {
    const l = ledger([game(10, "lost"), game(20, "won"), game(30, "lost")], { computerResetAt: 20 });
    expect(computerTries(l, "hard")).toEqual({ tries: 1, beaten: false });
  });

  it("totals every full computer game, also after the first win", () => {
    const games = [
      game(10, "won"),
      game(20, "lost"),
      game(30, "won", { difficulty: "easy" }),
      game(40, "lost", { finish: "resigned" }),
      game(50, "won", { source: "people", difficulty: undefined }),
    ];
    expect(countComputerGames(ledger(games))).toBe(3);
    expect(countComputerGames(ledger(games, { computerResetAt: 10 }))).toBe(2);
  });

  it("belongs to Get Good tiles whose winning game is known", () => {
    const l = ledger([game(10, "lost"), game(20, "won")]);
    expect(prizeTries(l, "get-good", 3)).toBe(2);
    expect(prizeTries(l, "get-good", 2)).toBeUndefined();
    expect(prizeTries(l, "challenger", 3)).toBeUndefined();
  });

  it("reads well", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 111].map(nthTry)).toEqual(
      ["first", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "111th"].map((n) => `${n} try`),
    );
    expect(triesLabel({ tries: 0, beaten: false })).toBe("");
    expect(triesLabel({ tries: 1, beaten: false })).toBe("1 try");
    expect(triesLabel({ tries: 4, beaten: true })).toBe("Beaten on try 4");
  });

  it("goes in the post and the picture's description only when shared", () => {
    const tile = { family: "get-good" as const, level: 3 };
    expect(prizesShareText([{ ...tile, tries: 4 }], "x")).toContain("\n\nBeat the computer on Hard on my 4th try.\n\n");
    expect(prizesShareText([tile], "x")).toContain("\n\nBeat the computer on Hard.\n\n");
    expect(prizesCardAlt([{ ...tile, tries: 4 }], "Ann")).toContain("Beat the computer on Hard. On the 4th try.");
    expect(prizesCardAlt([tile], "Ann")).not.toContain("try");
  });

  it("keeps the secret tile's secret", () => {
    const tile = { family: "get-good" as const, level: 4, tries: 12 };
    const text = prizesShareText([tile], "x");
    expect(text).toContain("Some prize tiles you have to find. It took me 12 tries.");
    expect(text + prizesCardAlt([tile], "Ann")).not.toMatch(/Wordtron|computer/);
  });
});
