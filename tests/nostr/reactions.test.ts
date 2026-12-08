import { describe, expect, it } from "vitest";
import { QUICK_REACTIONS, buildReactionTags } from "../../src/nostr/reactions";

const ID = "a".repeat(64);
const AUTHOR = "b".repeat(64);

describe("reactions", () => {
  it("offers Sidecar's eight quick reactions in its order", () => {
    expect(QUICK_REACTIONS).toEqual(["❤️", "🔥", "👍", "😂", "🙌", "🤙", "😮", "🫡"]);
  });

  it("tags the note with its relay and author, the author, and the kind", () => {
    expect(buildReactionTags({ id: ID, pubkey: AUTHOR, relay: "wss://relay.example" })).toEqual([
      ["e", ID, "wss://relay.example", AUTHOR],
      ["p", AUTHOR, "wss://relay.example"],
      ["k", "1"],
    ]);
  });

  it("leaves out a relay hint that isn't a relay", () => {
    expect(buildReactionTags({ id: ID, pubkey: AUTHOR, relay: "https://nope" })).toEqual([
      ["e", ID, "", AUTHOR],
      ["p", AUTHOR],
      ["k", "1"],
    ]);
  });

  it("prefers the author's write relay over where the note was seen", () => {
    const tags = buildReactionTags({
      id: ID,
      pubkey: AUTHOR,
      relay: "wss://seen.example",
      authorRelay: "wss://outbox.example",
    });
    expect(tags[0]).toEqual(["e", ID, "wss://outbox.example", AUTHOR]);
    expect(tags[1]).toEqual(["p", AUTHOR, "wss://outbox.example"]);
  });
});
