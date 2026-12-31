import { isGifUrl } from "../../src/utils/noteContent";
import { describe, expect, it } from "vitest";
import { nip19 } from "nostr-tools";
import { noteExcerpt, splitNoteContent, trimAroundBlocks } from "../../src/utils/noteContent";

const PK = "f".repeat(63) + "1";
const NPUB = nip19.npubEncode(PK);

describe("splitNoteContent", () => {
  it("returns plain text untouched", () => {
    expect(splitNoteContent("hello there")).toEqual([
      { type: "text", text: "hello there" },
    ]);
  });

  it("extracts mentions and links, leaving trailing punctuation as text", () => {
    const segs = splitNoteContent(
      `It's your turn, nostr:${NPUB}!\n\nhttps://wordswithzaps.com/game/abc.`,
    );
    expect(segs).toEqual([
      { type: "text", text: "It's your turn, " },
      { type: "mention", pubkey: PK, raw: `nostr:${NPUB}` },
      { type: "text", text: "!\n\n" },
      { type: "link", url: "https://wordswithzaps.com/game/abc" },
      { type: "text", text: "." },
    ]);
  });

  it("keeps an undecodable nostr URI as text", () => {
    expect(splitNoteContent("hi nostr:npub1qqqq")).toEqual([
      { type: "text", text: "hi nostr:npub1qqqq" },
    ]);
  });
});

describe("mediaKind", () => {
  it("recognizes images and videos by their file ending, https only", async () => {
    const { mediaKind } = await import("../../src/utils/noteContent");
    expect(mediaKind("https://blossom.primal.net/7ad5858b7cf7c5af198a8ac28339f7b04d76fda8b38ec94bb5daf07a43484b72.jpg")).toBe("image");
    expect(mediaKind("https://example.com/a/b.WEBP?x=1")).toBe("image");
    expect(mediaKind("https://example.com/clip.mp4")).toBe("video");
    expect(mediaKind("https://example.com/page.html")).toBeNull();
    expect(mediaKind("https://example.com/")).toBeNull();
    expect(mediaKind("http://example.com/a.jpg")).toBeNull();
    expect(mediaKind("not a url")).toBeNull();
  });
});

describe("trimAroundBlocks", () => {
  it("drops the line breaks around a block link and keeps other text", () => {
    const segs = splitNoteContent("Final board:\n\nhttps://x.example/a.png\n\nGG https://x.example/page");
    const out = trimAroundBlocks(segs, (url) => url.endsWith(".png"));
    expect(out).toEqual([
      { type: "text", text: "Final board:" },
      { type: "link", url: "https://x.example/a.png" },
      { type: "text", text: "GG " },
      { type: "link", url: "https://x.example/page" },
    ]);
  });
});


describe("isGifUrl", () => {
  it("goes by the file's name, ignoring what follows it", () => {
    expect(isGifUrl("https://example.com/a.GIF?w=200")).toBe(true);
    expect(isGifUrl("https://example.com/a.gif#x")).toBe(true);
    expect(isGifUrl("https://example.com/a.gift.png")).toBe(false);
  });
});

describe("noteExcerpt", () => {
  it("names the people mentioned instead of showing their keys", () => {
    const pubkey = "1".repeat(64);
    const note = `I just won 75 to 37 against nostr:${nip19.npubEncode(pubkey)} in\n\n#WordsWithZaps!`;
    expect(noteExcerpt(note, (pk) => (pk === pubkey ? "Theodore" : "?"))).toBe(
      "I just won 75 to 37 against @Theodore in #WordsWithZaps!",
    );
  });

  it("keeps an emoji at the cut whole", () => {
    expect(noteExcerpt("abc🏆⚡", () => "", 4)).toBe("abc🏆");
  });
});
