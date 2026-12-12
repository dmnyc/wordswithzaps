import { describe, expect, it } from "vitest";
import { withNoteHashtags } from "../../src/nostr/client";

describe("withNoteHashtags", () => {
  it("keeps one lowercase tag per hashtag", () => {
    const tags = withNoteHashtags(
      [["p", "abc"], ["t", "wordswithzaps"]],
      "I just won in #WordsWithZaps! #Bitcoin #bitcoin",
    );
    expect(tags).toEqual([["p", "abc"], ["t", "wordswithzaps"], ["t", "bitcoin"]]);
  });

  it("lowercases and dedupes existing tags", () => {
    expect(withNoteHashtags([["t", "Nostr"], ["t", "nostr"]], "no hashtags")).toEqual([["t", "nostr"]]);
  });

  it("ignores URL fragments and bare numbers", () => {
    expect(withNoteHashtags([], "see https://example.com/#top and #1")).toEqual([]);
  });
});
