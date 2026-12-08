import { describe, expect, it } from "vitest";
import {
  buildThreadReplyTags,
  gameIdFromAddress,
  hashtagTags,
  isRelayHint,
  rootOf,
} from "../../src/nostr/threadReply";
import { getGameThreadAddress } from "../../src/nostr/share";

const ME = "a".repeat(64);
const P1 = "b".repeat(64);
const P2 = "c".repeat(64);
const STRANGER = "d".repeat(64);
const ROOT = "1".repeat(64);
const MID = "2".repeat(64);
const RELAY = "wss://relay.damus.io";
const GAME = getGameThreadAddress("g1", P1);

describe("isRelayHint", () => {
  it("accepts only plain wss URLs", () => {
    expect(isRelayHint(RELAY)).toBe(true);
    expect(isRelayHint("ws://relay.example")).toBe(false);
    expect(isRelayHint("wss://bad host")).toBe(false);
    expect(isRelayHint('wss://x"><script>')).toBe(false);
    expect(isRelayHint(undefined)).toBe(false);
  });
});

describe("hashtagTags", () => {
  it("tags each hashtag once, lowercase", () => {
    expect(hashtagTags("GG #WordsWithZaps #nostr #Nostr")).toEqual([
      ["t", "wordswithzaps"],
      ["t", "nostr"],
    ]);
  });

  it("skips link fragments and bare numbers", () => {
    expect(hashtagTags("see https://example.com/#top and #1 and (#zap)")).toEqual([
      ["t", "zap"],
    ]);
  });
});

describe("rootOf", () => {
  it("uses the marked root", () => {
    expect(
      rootOf({ id: MID, pubkey: P2, tags: [["e", ROOT, RELAY, "root", P1]] }),
    ).toEqual({ id: ROOT, relay: RELAY, pubkey: P1 });
  });

  it("treats an event with no e tags as its own root", () => {
    expect(rootOf({ id: ROOT, pubkey: P1, tags: [], relay: RELAY })).toEqual({
      id: ROOT,
      relay: RELAY,
      pubkey: P1,
    });
  });
});

describe("gameIdFromAddress", () => {
  it("reads the game id out of a game address", () => {
    expect(gameIdFromAddress(GAME)).toBe("g1");
    expect(gameIdFromAddress("30023:abc:article")).toBeUndefined();
  });
});

describe("buildThreadReplyTags", () => {
  it("answers a root post with one root e tag carrying its hint and author", () => {
    const tags = buildThreadReplyTags({
      parent: { id: ROOT, pubkey: P1, tags: [["a", GAME], ["p", ME]], relay: RELAY },
      selfPubkey: ME,
      text: "nice!",
    });
    expect(tags).toEqual([
      ["e", ROOT, RELAY, "root", P1],
      ["a", GAME],
      ["p", P1],
      ["t", "wordswithzaps"],
      ["client", "Words With Zaps"],
    ]);
  });

  it("keeps the root's hint and author from a nested parent and p-tags everyone but me", () => {
    const tags = buildThreadReplyTags({
      parent: {
        id: MID,
        pubkey: STRANGER,
        relay: "wss://nos.lol",
        tags: [
          ["e", ROOT, RELAY, "root", P1],
          ["p", P1],
          ["p", ME],
          ["p", P2],
        ],
      },
      selfPubkey: ME,
      gameAddress: GAME,
      text: "rematch? #GG",
    });
    expect(tags).toEqual([
      ["e", ROOT, RELAY, "root", P1],
      ["e", MID, "wss://nos.lol", "reply", STRANGER],
      ["a", GAME],
      ["p", STRANGER],
      ["p", P1],
      ["p", P2],
      ["t", "wordswithzaps"],
      ["t", "gg"],
      ["client", "Words With Zaps"],
    ]);
  });

  it("never copies a non-wss relay from someone else's tag", () => {
    const tags = buildThreadReplyTags({
      parent: { id: MID, pubkey: P2, tags: [["e", ROOT, "http://evil", "root", P1]] },
      selfPubkey: ME,
      relayHintFor: (pk) => (pk === P1 ? RELAY : undefined),
    });
    expect(tags[0]).toEqual(["e", ROOT, RELAY, "root", P1]);
    expect(tags[1]).toEqual(["e", MID, "", "reply", P2]);
  });
});
