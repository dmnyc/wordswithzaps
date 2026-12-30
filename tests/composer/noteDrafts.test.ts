import { describe, expect, it } from "vitest";
import { draftAge, hasContent, newestFirst, type NoteDraft } from "../../src/composer/noteDrafts";
import {
  getStagedImages,
  removeStagedImages,
  restoreStagedImages,
  stageLinkedImage,
} from "../../src/composer/stagedImages";

const link = { url: "https://example.com/a.png", mime: "image/png", name: "a.png", preview: "https://example.com/a.png", width: 10, height: 20, alt: "A" };

describe("saved notes", () => {
  it("keeps only drafts with something in them", () => {
    const blank = { text: " \n", quote: null, images: [] };
    expect(hasContent(blank)).toBe(false);
    expect(hasContent({ ...blank, text: "Hi" })).toBe(true);
    expect(hasContent({ ...blank, quote: { ref: "nostr:note1x", first: false } })).toBe(true);
    stageLinkedImage("d", link);
    expect(hasContent({ ...blank, images: getStagedImages("d") })).toBe(true);
  });

  it("lists the newest first, without touching the list it was given", () => {
    const at = (savedAt: number) => ({ savedAt }) as NoteDraft;
    const given = [at(1), at(3), at(2)];
    expect(newestFirst(given).map((d) => d.savedAt)).toEqual([3, 2, 1]);
    expect(given.map((d) => d.savedAt)).toEqual([1, 3, 2]);
  });

  it("says how old a draft is", () => {
    const now = new Date(2026, 11, 30, 12).getTime();
    const ago = (minutes: number) => draftAge(now - minutes * 60_000, now);
    expect([0, 5, 59, 60, 1439, 1440, 10_079].map(ago)).toEqual([
      "Just now", "5m ago", "59m ago", "1h ago", "23h ago", "1d ago", "6d ago",
    ]);
    expect(ago(10_080)).not.toContain("ago");
  });

  it("swaps one draft's pictures for another's", () => {
    removeStagedImages("d", getStagedImages("d").map((i) => i.id));
    stageLinkedImage("d", link);
    const first = getStagedImages("d");
    restoreStagedImages("d", []);
    expect(getStagedImages("d")).toEqual([]);
    restoreStagedImages("d", first);
    expect(getStagedImages("d")).toEqual(first);
  });
});
