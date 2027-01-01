import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/nostr/client", () => ({ createEvent: vi.fn(), publishEvent: vi.fn() }));

import { prizePostTags } from "../../src/nostr/prizeShare";
import { PRIZE_FAMILY_BY_ID } from "../../src/prizes/catalog";
import { prizeFullName, prizeShareText, prizesCardAlt, prizesShareText, tileGrid } from "../../src/utils/prizeCard";

describe("prize tile posts", () => {
  it("shares Over 9000 without giving Wordtron away", () => {
    const tile = { family: "get-good" as const, level: 4 };
    const text = prizesShareText([tile], "https://x.example");
    expect(text).toContain("I earned the Over 9000 prize tile");
    expect(text).not.toContain("Wordtron");
    expect(prizesCardAlt([tile], "Ann")).not.toContain("Wordtron");
  });

  it("keeps the article in The Great Wordsmith", () => {
    const text = prizeShareText({ family: "wordsmith", level: 4 }, "x");
    expect(text).toContain("I earned The Great Wordsmith (Wordsmith Level 4) prize tile");
  });

  it("starts with the tile's full name, its goal and the link", () => {
    const text = prizeShareText({ family: "challenger", level: 2 }, "https://wordswithzaps.top");
    expect(text).toBe(
      "I earned the Challenger Level 2 prize tile in #WordsWithZaps.\n\n" +
        "Finish games against 3 different people.\n\nhttps://wordswithzaps.top",
    );
  });

  it("names Get Good levels by their own name and the family level", () => {
    expect(prizeFullName(PRIZE_FAMILY_BY_ID["get-good"], 2)).toBe("Word Nerd (Get Good Level 2)");
  });

  it("puts several tiles in one post, and names them for screen readers", () => {
    const tiles = [
      { family: "get-good" as const, level: 1 },
      { family: "challenger" as const, level: 2 },
    ];
    expect(prizesShareText(tiles, "https://x.example")).toBe(
      "I earned 2 prize tiles in #WordsWithZaps.\n\nhttps://x.example",
    );
    expect(prizesCardAlt(tiles, "Ann")).toBe(
      "Ann earned 2 prize tiles in Words With Zaps: Shuffler (Get Good Level 1), Challenger Level 2.",
    );
    expect(prizesShareText(tiles, "x", "all")).toBe("I've earned 2 prize tiles so far in #WordsWithZaps.\n\nx");
    expect(prizesShareText(tiles, "x", "more")).toBe("I've earned 2 more prize tiles in #WordsWithZaps.\n\nx");
    expect(prizesCardAlt(tiles, "Ann", "all")).toMatch(/^Ann has earned 2 prize tiles in Words With Zaps: /);
    expect(prizesShareText([tiles[1]], "x")).toBe(prizeShareText(tiles[1], "x"));
  });

  it("fits any number of tiles in the picture's square without overlapping", () => {
    for (let n = 2; n <= 9; n++) {
      const { size, spots } = tileGrid(n);
      expect(spots).toHaveLength(n);
      for (const [x, y] of spots) {
        expect(x).toBeGreaterThanOrEqual(45);
        expect(x + size).toBeLessThanOrEqual(585);
        expect(y).toBeGreaterThanOrEqual(45);
        expect(y + size).toBeLessThanOrEqual(585);
      }
      const apart = spots.every(([x, y], i) =>
        spots.every(([a, b], j) => i === j || Math.abs(x - a) >= size || Math.abs(y - b) >= size),
      );
      expect(apart).toBe(true);
    }
  });

  it("tags the app hashtag once, other hashtags, the image and the client", () => {
    const media = { url: "https://b.example/x.png", sha256: "ab", size: 1, mime: "image/png", dim: "1200x630", alt: "a" };
    const tags = prizePostTags("Look #WordsWithZaps #nostr", media);
    expect(tags.filter((t) => t[0] === "t")).toEqual([["t", "wordswithzaps"], ["t", "nostr"]]);
    expect(tags.some((t) => t[0] === "imeta" && t[1] === "url https://b.example/x.png")).toBe(true);
    expect(tags[tags.length - 1]).toEqual(["client", "Words With Zaps"]);
  });
});
