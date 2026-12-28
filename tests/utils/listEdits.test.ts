import { describe, expect, it } from "vitest";
import { nextCreatedAt, nextFollowTags, nextMuteLists, readLooksSafe } from "../../src/utils/listEdits";

const A = "a".repeat(64);
const B = "b".repeat(64);

describe("follow list edits", () => {
  it("adds a person and keeps every other tag", () => {
    const tags = [["p", B, "wss://r.example", "bob"], ["t", "nostr"]];
    const next = nextFollowTags(tags, A, true);
    expect(next.changed).toBe(true);
    expect(next.tags).toEqual([...tags, ["p", A]]);
  });

  it("removes only that person, and does nothing when there's nothing to do", () => {
    const tags = [["p", A], ["p", B]];
    expect(nextFollowTags(tags, A, false)).toEqual({ tags: [["p", B]], changed: true });
    expect(nextFollowTags(tags, A, true).changed).toBe(false);
    expect(nextFollowTags([["p", B]], A, false).changed).toBe(false);
  });
});

describe("mute list edits", () => {
  it("mutes privately and leaves the public part alone", () => {
    const pub = [["t", "airdrop"], ["word", "gm"]];
    const next = nextMuteLists(pub, [["p", B]], A, true);
    expect(next).toEqual({
      publicTags: pub,
      privateTags: [["p", B], ["p", A]],
      changed: true,
      rewrite: true,
    });
  });

  it("doesn't add someone already muted, publicly or privately", () => {
    expect(nextMuteLists([["p", A]], [], A, true).changed).toBe(false);
    expect(nextMuteLists([], [["p", A, "spam"]], A, true).changed).toBe(false);
  });

  it("unmutes from either part, re-encrypting only when the private part changed", () => {
    const fromPublic = nextMuteLists([["p", A], ["t", "x"]], [["p", B]], A, false);
    expect(fromPublic).toMatchObject({ publicTags: [["t", "x"]], privateTags: [["p", B]], changed: true, rewrite: false });
    const fromPrivate = nextMuteLists([["t", "x"]], [["p", A, "spam"], ["p", B]], A, false);
    expect(fromPrivate).toMatchObject({ publicTags: [["t", "x"]], privateTags: [["p", B]], changed: true, rewrite: true });
  });
});

describe("fail-closed reads", () => {
  it("trusts a missing list only for a profile with nothing held on this device", () => {
    expect(readLooksSafe({ ownRelayAnswered: true, found: false, entries: 0, hasProfile: true, heldEntries: 0 })).toBe(true);
    expect(readLooksSafe({ ownRelayAnswered: true, found: false, entries: 0, hasProfile: false, heldEntries: 0 })).toBe(false);
    expect(readLooksSafe({ ownRelayAnswered: true, found: false, entries: 0, hasProfile: true, heldEntries: 12 })).toBe(false);
  });

  it("refuses a list that reads as empty when this device holds entries", () => {
    expect(readLooksSafe({ ownRelayAnswered: true, found: true, entries: 0, hasProfile: true, heldEntries: 5 })).toBe(false);
    expect(readLooksSafe({ ownRelayAnswered: true, found: true, entries: 3, hasProfile: false, heldEntries: 5 })).toBe(true);
  });

  it("refuses a list older than the one this device holds, or that none of your relays confirmed", () => {
    const read = { found: true, entries: 40, hasProfile: true, heldEntries: 50, createdAt: 100, ownRelayAnswered: true };
    expect(readLooksSafe({ ...read, heldAt: 101 })).toBe(false);
    expect(readLooksSafe({ ...read, heldAt: 100 })).toBe(true);
    expect(readLooksSafe(read)).toBe(true);
    expect(readLooksSafe({ ...read, ownRelayAnswered: false })).toBe(false);
  });

  it("dates the new list after the one it replaces", () => {
    expect(nextCreatedAt(1000, 900)).toBe(1001);
    expect(nextCreatedAt(800, 900)).toBe(900);
    expect(nextCreatedAt(undefined, 900)).toBe(900);
  });
});
