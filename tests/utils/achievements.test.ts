import { describe, expect, it } from "vitest";
import { congratsZapMessage, isBigMove, isHighScore, moveHighlights } from "../../src/utils/achievements";

const move = (over: Partial<Parameters<typeof moveHighlights>[0]>) => ({
  word: "CAT",
  score: 10,
  coords: ["6,6", "6,8"],
  ...over,
});

describe("a move big enough to offer its snapshot", () => {
  it("scores 40 or more, without an opening word's free center points", () => {
    expect(isHighScore(39, ["6,6"])).toBe(false);
    expect(isHighScore(40, ["6,6"])).toBe(true);
    expect(isHighScore(60, ["7,7", "8,7"])).toBe(false);
    expect(isHighScore(61, ["7,7", "8,7"])).toBe(true);
    expect(isHighScore(0, [])).toBe(false);
  });
});

describe("move highlights", () => {
  it("ignores everyday moves, passes and swaps", () => {
    expect(moveHighlights(move({}))).toBeNull();
    expect(moveHighlights(move({ word: "(pass)", score: 0, coords: [] }))).toBeNull();
    expect(moveHighlights(move({ word: "(exchange)", score: 0, coords: [] }))).toBeNull();
  });

  it("lists every bonus a move earned, not only the best one", () => {
    const h = moveHighlights(
      move({
        word: "bitcoin, at",
        score: 120,
        coords: ["0,0", "1,0", "2,0", "3,0", "4,0", "5,0", "2,2"],
        bonusWords: ["bitcoin", "BITCOIN"],
        zapBonus: 42,
      }),
    )!;
    expect(h).toEqual({
      word: "BITCOIN",
      score: 120,
      zapathon: true,
      zapSquarePoints: 42,
      bonusWords: ["BITCOIN"],
      doubleWord: true,
    });
    expect(isBigMove(h)).toBe(true);
    expect(congratsZapMessage(h)).toContain("#Zapathon");
  });

  it("counts a corner zap square even when an older game didn't record its points", () => {
    expect(moveHighlights(move({ coords: ["14,14"] }))?.zapSquarePoints).toBe(21);
  });

  it("doesn't celebrate the center, which every opening word covers", () => {
    const opening = { coords: ["6,7", "7,7", "8,7"], zapBonus: 21 };
    expect(moveHighlights(move({ ...opening, score: 31 }))).toBeNull();
    // Its 21 points don't count toward a good score either.
    expect(moveHighlights(move({ ...opening, score: 60 }))).toBeNull();
    expect(moveHighlights(move({ ...opening, score: 61 }))?.zapSquarePoints).toBe(0);
  });

  it("gives plain good moves a banner: 40 points, or 25 on a double word square", () => {
    const high = moveHighlights(move({ score: 40 }))!;
    const double = moveHighlights(move({ score: 25, coords: ["7,1"] }))!;
    expect([isBigMove(high), isBigMove(double)]).toEqual([false, false]);
    expect(congratsZapMessage(high)).toContain("word score");
    expect(congratsZapMessage(double)).toContain("Double Word");
    expect(moveHighlights(move({ score: 39 }))).toBeNull();
    expect(moveHighlights(move({ score: 24, coords: ["7,1"] }))).toBeNull();
  });
});
