import { describe, expect, it } from "vitest";
import EMOJI_GROUPS from "../../src/composer/emojiData";
import { indexEmoji, searchEmoji } from "../../src/composer/emojiSearch";

const groups = indexEmoji(EMOJI_GROUPS);
const chars = (q: string) => searchEmoji(groups, q).map((r) => r[0]);

describe("emoji search", () => {
  it("loads the whole table in nine groups", () => {
    expect(groups).toHaveLength(9);
    expect(groups.reduce((n, [, rows]) => n + rows.length, 0)).toBe(1914);
  });

  it("matches at word starts, in any case, across punctuation", () => {
    expect(chars("ital")).toContain("🇮🇹");
    expect(chars("ITAL")).toContain("🇮🇹");
    expect(chars("eyes")).toContain("😍");
    // Not mid-word: "art" must not find "heart".
    expect(chars("art")).not.toContain("❤️");
  });

  it("knows the app's own words", () => {
    expect(chars("zap")).toContain("⚡");
    expect(chars("spock")).toEqual(["🖖"]);
  });

  it("returns nothing for an empty query and caps long result lists", () => {
    expect(chars("  ")).toEqual([]);
    expect(searchEmoji(groups, "face", 10)).toHaveLength(10);
  });
});
