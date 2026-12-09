import { nip19 } from "nostr-tools";
import { describe, expect, it } from "vitest";
import { encodeMentions, followMatchScore, mentionedPubkeys } from "../../src/utils/mentions";

const KEITH = "b".repeat(64);
const AMY = "c".repeat(64);

describe("mentions", () => {
  it("turns a pre-pill draft's picked names into nostr: mentions, whole names only", () => {
    const npub = nip19.npubEncode(KEITH);
    const text = encodeMentions("GG @Keith Meola! cc @Keith Meolanator, @Amy", [
      { name: "Keith Meola", pubkey: KEITH },
      { name: "Amy", pubkey: AMY },
    ]);
    expect(text).toBe(
      `GG nostr:${npub}! cc @Keith Meolanator, nostr:${nip19.npubEncode(AMY)}`,
    );
  });

  it("lists mentioned pubkeys once each, in order", () => {
    const k = nip19.npubEncode(KEITH);
    const a = nip19.npubEncode(AMY);
    expect(mentionedPubkeys(`nostr:${a} hi nostr:${k} and nostr:${a}`)).toEqual([AMY, KEITH]);
  });
});

describe("followMatchScore", () => {
  it("ranks exact names, then prefixes, then word starts, NIP-05s and substrings", () => {
    expect(followMatchScore({ name: "keith" }, "keith")).toBe(0);
    expect(followMatchScore({ displayName: "Keith Meola" }, "keith")).toBe(1);
    expect(followMatchScore({ displayName: "Dr. Keith" }, "keith")).toBe(2);
    expect(followMatchScore({ name: "km", nip05: "keith@primal.net" }, "keith")).toBe(3);
    expect(followMatchScore({ name: "mykeithy" }, "keith")).toBe(4);
    expect(followMatchScore({ name: "amy" }, "keith")).toBe(-1);
    expect(followMatchScore({ name: "keith" }, "")).toBe(-1);
  });
});
