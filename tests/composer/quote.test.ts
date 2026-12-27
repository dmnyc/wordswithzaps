import { describe, expect, it } from "vitest";
import { nip19 } from "nostr-tools";
import {
  quoteFromPaste,
  splitQuotes,
  takeTrailingQuote,
  withAttachments,
} from "../../src/composer/quote";
import { buildNote } from "../../src/nostr/notePost";

const AUTHOR = "c".repeat(64);
const ID = "d".repeat(64);
const nevent = nip19.neventEncode({ id: ID, author: AUTHOR, relays: ["wss://relay.example"] });
const ref = `nostr:${nevent}`;
const note = nip19.noteEncode("e".repeat(64));
const naddr = nip19.naddrEncode({ kind: 30023, pubkey: AUTHOR, identifier: "post", relays: [] });
const npub = nip19.npubEncode(AUTHOR);
const A = "https://x.example/a.jpg";
const B = "https://x.example/b.jpg";

describe("a quoted post in a note", () => {
  it("is recognized when a paste is nothing but its address", () => {
    expect(quoteFromPaste(ref)).toBe(ref);
    expect(quoteFromPaste(`  ${nevent}\n`)).toBe(ref);
    expect(quoteFromPaste(`${nevent}\n${ref}`)).toBe(ref);
    expect(quoteFromPaste(note)).toBe(`nostr:${note}`);
    expect(quoteFromPaste(naddr)).toBe(`nostr:${naddr}`);
  });

  it("leaves every other paste as text", () => {
    for (const text of [
      "",
      "hello",
      `look ${ref}`,
      npub,
      `nostr:${npub}`,
      `${ref} nostr:${note}`,
      nevent.slice(0, -3),
      `https://njump.me/${nevent}`,
      A,
    ]) {
      expect(quoteFromPaste(text)).toBeNull();
    }
  });

  it("is offered when the text ends on it, on its own line", () => {
    expect(takeTrailingQuote(`look at this\n\n${nevent}\n`)).toEqual({ head: "look at this", ref });
    expect(takeTrailingQuote(ref)).toEqual({ head: "", ref });
    for (const text of ["", "words", `look ${ref}`, `${ref}\nmy reply`, `x\n${ref}\nnostr:${note}`]) {
      expect(takeTrailingQuote(text)).toBeNull();
    }
  });

  it("goes out after the images, or before them", () => {
    expect(withAttachments("hi", [A, B], { ref, first: false })).toBe(`hi\n\n${A}\n${B}\n\n${ref}`);
    expect(withAttachments("hi", [A, B], { ref, first: true })).toBe(`hi\n\n${ref}\n\n${A}\n${B}`);
    expect(withAttachments("", [], { ref, first: true })).toBe(ref);
  });

  it("is tagged once wherever it sits", () => {
    for (const first of [true, false]) {
      const text = withAttachments("hi", [A], { ref, first });
      const { content, tags } = buildNote({ text, media: [{ url: A, mime: "image/jpeg", dim: "1x1", alt: "" }] });
      expect(content).toBe(text);
      expect(tags.filter((t) => t[0] === "q")).toEqual([["q", ID, "wss://relay.example", AUTHOR]]);
      expect(tags.filter((t) => t[0] === "p")).toEqual([["p", AUTHOR]]);
      expect(tags.filter((t) => t[0] === "imeta")).toHaveLength(1);
    }
  });

  it("splits a preview around the posts written into the text", () => {
    expect(splitQuotes(`before\n\n${ref}\n\nafter`)).toEqual([
      { type: "text", text: "before" },
      { type: "quote", ref },
      { type: "text", text: "after" },
    ]);
    expect(splitQuotes("just words")).toEqual([{ type: "text", text: "just words" }]);
  });
});
