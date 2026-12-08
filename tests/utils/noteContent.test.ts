import { describe, expect, it } from "vitest";
import { nip19 } from "nostr-tools";
import { splitNoteContent } from "../../src/utils/noteContent";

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
