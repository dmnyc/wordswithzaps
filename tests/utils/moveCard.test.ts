import { describe, expect, it } from "vitest";
import { bonusKind, moveCardAlt, wordTiles, type MoveCardData } from "../../src/utils/moveCard";

const base: MoveCardData = {
  word: "KITE",
  points: 12,
  board: {
    "4,7": "K",
    "5,7": { letter: "I", isBlank: true },
    "6,7": "T",
    "7,7": "E",
    "5,8": "S",
  },
  placed: [{ x: 5, y: 7 }],
  playerName: "Daniel",
  opponentName: "Tico",
  playerScore: 1,
  opponentScore: 0,
};

describe("move card", () => {
  it("reads the word's tiles off the board, so blanks show as blanks", () => {
    expect(wordTiles(base)).toEqual([
      { letter: "K", isBlank: false },
      { letter: "I", isBlank: true },
      { letter: "T", isBlank: false },
      { letter: "E", isBlank: false },
    ]);
  });

  it("follows a single tile down a column when that is the word", () => {
    const d = { ...base, word: "IS", placed: [{ x: 5, y: 8 }] };
    expect(wordTiles(d).map((t) => t.letter).join("")).toBe("IS");
    expect(wordTiles(d)[0].isBlank).toBe(true);
  });

  it("falls back to the plain letters when the board does not spell the word", () => {
    expect(wordTiles({ ...base, word: "ZAP" })).toEqual([
      { letter: "Z", isBlank: false },
      { letter: "A", isBlank: false },
      { letter: "P", isBlank: false },
    ]);
  });

  it("says what happened in the alt text", () => {
    expect(moveCardAlt({ ...base, points: 1 })).toBe(
      "Daniel played KITE for 1 point in Words With Zaps. Score: Daniel 1, Tico 0.",
    );
  });
});

describe("bonusKind", () => {
  it("colors NIP purple (Nostr) and BIP orange (Bitcoin)", () => {
    expect(bonusKind("nip")).toBe("nostr");
    expect(bonusKind("NIPS")).toBe("nostr");
    expect(bonusKind("BIP")).toBe("bitcoin");
    expect(bonusKind("bips")).toBe("bitcoin");
  });
});
