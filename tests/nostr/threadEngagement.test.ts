import { beforeEach, describe, expect, it, vi } from "vitest";
import { nip19 } from "nostr-tools";

const mockCreateEvent = vi.fn();
const mockPublishEvent = vi.fn();
const mockFetchEvents = vi.fn();
const mockFetchUserReadRelays = vi.fn();
const mockGetDiscoveryRelayUrls = vi.fn();
const mockGetCurrentUser = vi.fn();

vi.mock("../../src/nostr/client", () => ({
  createEvent: (...args: unknown[]) => mockCreateEvent(...args),
  publishEvent: (...args: unknown[]) => mockPublishEvent(...args),
  fetchEvents: (...args: unknown[]) => mockFetchEvents(...args),
  fetchUserReadRelays: (...args: unknown[]) => mockFetchUserReadRelays(...args),
  fetchUserWriteRelays: async () => [],
  getDiscoveryRelayUrls: (...args: unknown[]) => mockGetDiscoveryRelayUrls(...args),
  getCurrentUser: () => mockGetCurrentUser(),
}));

import {
  aggregateThreadEngagement,
  applyOptimisticReaction,
  applyOptimisticRepost,
  applyOptimisticZap,
  buildQuotePost,
  buildRepostTags,
  publishQuotePost,
  publishRepost,
} from "../../src/nostr/threadEngagement";

const P1 = "a".repeat(64);
const P2 = "b".repeat(64);
const P3 = "c".repeat(64);
const EV1 = "1".repeat(64);
const EV2 = "2".repeat(64);
const OTHER = "9".repeat(64);

describe("threadEngagement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchUserReadRelays.mockResolvedValue(["wss://relay.damus.io"]);
    mockGetDiscoveryRelayUrls.mockResolvedValue(["wss://relay.damus.io"]);
    mockGetCurrentUser.mockReturnValue({ pubkey: P1 });
    mockCreateEvent.mockImplementation(
      (kind: number, content: string, tags: string[][]) => ({
        kind,
        content,
        tags,
        id: "f".repeat(64),
      }),
    );
    mockPublishEvent.mockResolvedValue(new Set([{ url: "wss://relay.damus.io" }]));
  });

  describe("aggregateThreadEngagement", () => {
    it("aggregates reactions, zaps, and reposts per note", () => {
      const zapReq1 = JSON.stringify({
        kind: 9734,
        pubkey: P2,
        content: "Played OCEAN for 18 points!",
        tags: [
          ["p", P1],
          ["e", EV1],
          ["amount", "21000"],
        ],
      });
      const zapReq2 = JSON.stringify({
        kind: 9734,
        pubkey: P1,
        content: "Nice move",
        tags: [
          ["p", P2],
          ["e", EV2],
          ["amount", "50000"],
        ],
      });

      const res = aggregateThreadEngagement(
        [
          // Reactions on EV1
          { id: "r1", kind: 7, pubkey: P1, content: "+", tags: [["e", EV1]] },
          { id: "r2", kind: 7, pubkey: P2, content: "", tags: [["e", EV1]] },
          // Duplicate from P2 shouldn't double count
          { id: "r3", kind: 7, pubkey: P2, content: "❤️", tags: [["e", EV1]] },
          { id: "r4", kind: 7, pubkey: P3, content: "🔥", tags: [["e", EV1]] },
          // Downvote ignored
          { id: "r5", kind: 7, pubkey: P3, content: "-", tags: [["e", EV1]] },
          // Unrelated event ignored
          { id: "r6", kind: 7, pubkey: P3, content: "👍", tags: [["e", OTHER]] },
          // Last e-tag wins per NIP-25
          {
            id: "r7",
            kind: 7,
            pubkey: P3,
            content: "🤙",
            tags: [
              ["e", EV1],
              ["e", EV2],
            ],
          },
          // Zap on EV1 via bolt11 (100 sats = lnbc1u1...)
          {
            id: "z1",
            kind: 9735,
            pubkey: P3,
            content: "",
            created_at: 1000,
            tags: [
              ["e", EV1],
              ["bolt11", "lnbc1u1p0test"],
              ["description", zapReq1],
            ],
          },
          // Duplicate zap receipt ID ignored
          {
            id: "z1",
            kind: 9735,
            pubkey: P3,
            content: "",
            created_at: 1000,
            tags: [
              ["e", EV1],
              ["bolt11", "lnbc1u1p0test"],
              ["description", zapReq1],
            ],
          },
          // Zap on EV2 via fallback amount tag (50 sats)
          {
            id: "z2",
            kind: 9735,
            pubkey: P3,
            content: "",
            created_at: 2000,
            tags: [["description", zapReq2]],
          },
          // Reposts on EV1
          { id: "rp1", kind: 6, pubkey: P1, content: "", tags: [["e", EV1]] },
          { id: "rp2", kind: 6, pubkey: P2, content: "", tags: [["e", EV1]] },
          { id: "rp3", kind: 6, pubkey: P2, content: "", tags: [["e", EV1]] },
        ],
        [EV1, EV2],
        P1,
      );

      expect(res[EV1].reactions).toEqual([
        { emoji: "❤️", count: 2, mine: true, pubkeys: [P1, P2] },
        { emoji: "🔥", count: 1, mine: false, pubkeys: [P3] },
      ]);
      expect(res[EV1].zapTotalSats).toBe(100);
      expect(res[EV1].zapCount).toBe(1);
      expect(res[EV1].myZapSats).toBe(0);
      expect(res[EV1].zaps[0]).toMatchObject({
        id: "z1",
        senderPubkey: P2,
        amountSats: 100,
        comment: "Played OCEAN for 18 points!",
      });
      expect(res[EV1].repostCount).toBe(2);
      expect(res[EV1].repostedByMe).toBe(true);

      expect(res[EV2].reactions).toEqual([
        { emoji: "🤙", count: 1, mine: false, pubkeys: [P3] },
      ]);
      expect(res[EV2].zapTotalSats).toBe(50);
      expect(res[EV2].myZapSats).toBe(50);
      expect(res[EV2].repostCount).toBe(0);
    });
  });

  describe("optimistic engagement helpers", () => {
    it("updates reactions, zaps, and reposts cleanly without duplicating mine", () => {
      let state = applyOptimisticReaction(undefined, "🔥", P1);
      state = applyOptimisticReaction(state, "🔥", P1);
      expect(state.reactions).toEqual([
        { emoji: "🔥", count: 1, mine: true, pubkeys: [P1] },
      ]);

      state = applyOptimisticZap(state, {
        senderPubkey: P1,
        amountSats: 21,
        comment: "GG!",
      });
      expect(state.zapTotalSats).toBe(21);
      expect(state.myZapSats).toBe(21);
      expect(state.zapCount).toBe(1);
      expect(state.zaps[0].comment).toBe("GG!");

      state = applyOptimisticRepost(state, P1);
      state = applyOptimisticRepost(state, P1);
      expect(state.repostCount).toBe(1);
      expect(state.repostedByMe).toBe(true);
    });
  });

  describe("reposts and quote posts", () => {
    it("builds NIP-18 kind 6 repost tags and publishes with rawEvent content", async () => {
      expect(
        buildRepostTags({ id: EV1, pubkey: P2, relay: "wss://relay.damus.io" }),
      ).toEqual([
        ["e", EV1, "wss://relay.damus.io"],
        ["p", P2, "wss://relay.damus.io"],
        ["k", "1"],
      ]);

      const raw = JSON.stringify({ id: EV1, kind: 1, pubkey: P2, content: "hi" });
      await publishRepost({
        id: EV1,
        pubkey: P2,
        relay: "wss://relay.damus.io",
        rawEvent: raw,
      });
      expect(mockCreateEvent).toHaveBeenCalledWith(6, raw, [
        ["e", EV1, "wss://relay.damus.io"],
        ["p", P2, "wss://relay.damus.io"],
        ["k", "1"],
      ]);
    });

    it("builds a standalone NIP-18/NIP-27 quote post without game a-tag", async () => {
      const built = buildQuotePost({
        text: "What a move! #Scrabble",
        target: { id: EV1, pubkey: P2, relay: "wss://relay.damus.io" },
        selfPubkey: P1,
      });

      const expectedNevent = nip19.neventEncode({
        id: EV1,
        relays: ["wss://relay.damus.io"],
        author: P2,
      });
      expect(built.content).toBe(`What a move! #Scrabble\n\nnostr:${expectedNevent}`);
      expect(built.tags).toEqual([
        ["q", EV1, "wss://relay.damus.io", P2],
        ["p", P2],
        ["t", "wordswithzaps"],
        ["t", "scrabble"],
        ["client", "Words With Zaps"],
      ]);
      expect(built.tags.some((t) => t[0] === "a")).toBe(false);

      const res = await publishQuotePost({
        text: "Great game!",
        target: { id: EV1, pubkey: P2, relay: "wss://relay.damus.io" },
      });
      expect(res.relays).toEqual(["wss://relay.damus.io"]);
      expect(mockCreateEvent).toHaveBeenCalledWith(
        1,
        expect.stringContaining(`nostr:${expectedNevent}`),
        expect.arrayContaining([["q", EV1, "wss://relay.damus.io", P2]]),
      );
    });

    it("does not p-tag yourself when quoting your own note", () => {
      const built = buildQuotePost({
        text: "Check this play",
        target: { id: EV1, pubkey: P1 },
        selfPubkey: P1,
      });
      expect(built.tags.filter((t) => t[0] === "p")).toEqual([]);
    });
  });
});
