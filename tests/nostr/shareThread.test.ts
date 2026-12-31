import { describe, it, expect, beforeEach, vi } from "vitest";
import { nip19 } from "nostr-tools";

const mockFetchEvents = vi.fn();
const mockPublishEvent = vi.fn();
const mockCreateEvent = vi.fn();
const mockFetchUserReadRelays = vi.fn();
const mockGetDiscoveryRelayUrls = vi.fn();
const mockGetCurrentUser = vi.fn();

vi.mock("../../src/nostr/client", () => ({
  createEvent: (...args: unknown[]) => mockCreateEvent(...args),
  fetchEvents: (...args: unknown[]) => mockFetchEvents(...args),
  publishEvent: (...args: unknown[]) => mockPublishEvent(...args),
  fetchUserReadRelays: (...args: unknown[]) => mockFetchUserReadRelays(...args),
  // No NIP-65 write relays known: hints fall back to the thread's relay.
  fetchUserWriteRelays: async () => [],
  getDiscoveryRelayUrls: (...args: unknown[]) =>
    mockGetDiscoveryRelayUrls(...args),
  getCurrentUser: () => mockGetCurrentUser(),
}));

vi.mock("../../src/nostr/encryption", () => ({
  encryptDirectMessage: vi.fn().mockResolvedValue("ciphertext"),
}));

import {
  buildGameThreadTags,
  clearGameThreadCache,
  decodeReplyTarget,
  fetchGameThreadPosts,
  getCachedGameThread,
  getFreshOpponentZapTarget,
  getGameThreadAddress,
  getLastAuthorEventId,
  publishShareMessage,
  resolveGameThreadFromEvents,
  type ThreadEventLike,
} from "../../src/nostr/share";
import { getShareMethodDefault } from "../../src/settings/appSettings";

const P1 = "a".repeat(64);
const P2 = "b".repeat(64);
const P3 = "c".repeat(64);
const EV1 = "1".repeat(64);
const EV2 = "2".repeat(64);
const EV3 = "3".repeat(64);
const EXT = "9".repeat(64);

describe("Game thread sharing (NIP-10 kind 1 replies)", () => {
  beforeEach(() => {
    clearGameThreadCache();
    vi.clearAllMocks();
    mockFetchUserReadRelays.mockResolvedValue(["wss://relay.damus.io"]);
    mockGetDiscoveryRelayUrls.mockResolvedValue(["wss://relay.damus.io"]);
    mockFetchEvents.mockResolvedValue([]);
    mockGetCurrentUser.mockReturnValue({ pubkey: P1 });
    let counter = 0;
    mockCreateEvent.mockImplementation(
      (kind: number, content: string, tags: string[][]) => ({
        kind,
        content,
        tags,
        id: "",
        pubkey: "",
        created_at: 0,
      }),
    );
    mockPublishEvent.mockImplementation(async (ev: Record<string, unknown>) => {
      counter += 1;
      ev.id = String(counter).repeat(64);
      ev.pubkey = (mockGetCurrentUser() as { pubkey: string } | null)?.pubkey || P1;
      ev.created_at = 1700000000 + counter * 10;
      return new Set([{ url: "wss://relay.damus.io" }]);
    });
  });

  describe("a thread that didn't load", () => {
    const context = { gameId: "game-123", playerOne: P1, playerTwo: P2 };
    const known = {
      rootEventId: EV1,
      rootAuthor: P1,
      lastEventId: EV1,
      lastAuthor: P1,
      lastCreatedAt: 1700000000,
      postCount: 1,
    };
    const post = {
      id: EV1,
      kind: 1,
      pubkey: P1,
      content: "CATS for 28",
      created_at: 1700000000,
      tags: [["a", getGameThreadAddress("game-123", P1)]],
    };
    type Options = { waitForAllRelays?: boolean; onAnswered?: (urls: Set<string>) => void };
    /** The first look finds nothing; `second` answers the thorough one. */
    const relays = (second: unknown[], answered: string[]) =>
      mockFetchEvents.mockImplementation(async (_filter: unknown, options: Options) => {
        if (!options.waitForAllRelays) return [];
        options.onAnswered?.(new Set(answered));
        return second;
      });

    it("isn't taken for no thread when too few relays answer", async () => {
      relays([], []);
      expect((await fetchGameThreadPosts(context, null)).missing).toBe(true);
      relays([], ["wss://one"]);
      expect((await fetchGameThreadPosts(context, null)).missing).toBe(true);
    });

    it("counts as no thread once two relays have looked", async () => {
      relays([], ["wss://one", "wss://two"]);
      expect(await fetchGameThreadPosts(context, null)).toEqual({
        posts: [],
        thread: null,
        missing: false,
      });
    });

    it("is missing, never empty, when the game is known to have one", async () => {
      relays([], ["wss://one", "wss://two"]);
      const result = await fetchGameThreadPosts(context, known);
      expect(result.missing).toBe(true);
      expect(result.thread?.rootEventId).toBe(EV1);
    });

    it("shows up when a slower relay has it", async () => {
      relays([post], ["wss://one"]);
      const result = await fetchGameThreadPosts(context, null);
      expect(result.missing).toBe(false);
      expect(result.posts.map((p) => p.id)).toEqual([EV1]);
    });

    it("is replied to, not started again, when a slower relay has it", async () => {
      relays([post], ["wss://one"]);
      const result = await publishShareMessage({
        text: "My move",
        shareMode: "public-thread",
        recipientPubkey: P2,
        gameContext: context,
        gameThread: null,
      });
      expect(result.thread?.rootEventId).toBe(EV1);
    });
  });

  describe("default share setting", () => {
    it("defaults to public-thread when unset", () => {
      expect(getShareMethodDefault()).toBe("public-thread");
    });
  });

  describe("getGameThreadAddress", () => {
    it("builds deterministic NIP-33 coordinate for the game", () => {
      expect(getGameThreadAddress("game-123", P1)).toBe(
        `30078:${P1}:wordswithzaps_v1_game-123`,
      );
    });
  });

  describe("decodeReplyTarget", () => {
    it("decodes 64-char hex event IDs", () => {
      expect(decodeReplyTarget(EV1.toUpperCase())).toEqual({
        eventId: EV1,
      });
    });

    it("decodes note1 identifiers", () => {
      const note = nip19.noteEncode(EV1);
      expect(decodeReplyTarget(note)).toEqual({ eventId: EV1 });
    });

    it("decodes nevent1 identifiers with author and relay hint", () => {
      const nevent = nip19.neventEncode({
        id: EV1,
        author: P2,
        relays: ["wss://nos.lol"],
      });
      expect(decodeReplyTarget(nevent)).toEqual({
        eventId: EV1,
        author: P2,
        relayHint: "wss://nos.lol",
      });
    });

    it("throws on empty or invalid identifiers", () => {
      expect(() => decodeReplyTarget("")).toThrow();
      expect(() => decodeReplyTarget("not-a-note")).toThrow();
    });
  });

  describe("resolveGameThreadFromEvents", () => {
    it("returns null for empty input", () => {
      expect(resolveGameThreadFromEvents([])).toBeNull();
    });

    it("resolves a single root post", () => {
      const state = resolveGameThreadFromEvents([
        { id: EV1, pubkey: P1, created_at: 100, tags: [["t", "wordswithzaps"]] },
      ]);
      expect(state).toEqual({
        rootEventId: EV1,
        rootAuthor: P1,
        lastEventId: EV1,
        lastAuthor: P1,
        lastCreatedAt: 100,
        postCount: 1,
        lastEventByAuthor: {
          [P1]: { eventId: EV1, createdAt: 100 },
        },
      });
    });

    it("orders out-of-order events, deduplicates IDs, and tracks root + latest", () => {
      const events: ThreadEventLike[] = [
        {
          id: EV3,
          pubkey: P1,
          created_at: 300,
          tags: [
            ["e", EV1, "", "root", P1],
            ["e", EV2, "", "reply", P2],
          ],
        },
        {
          id: EV1,
          pubkey: P1,
          created_at: 100,
          tags: [["t", "wordswithzaps"]],
        },
        {
          id: EV2,
          pubkey: P2,
          created_at: 200,
          tags: [["e", EV1, "", "root", P1]],
        },
        // Duplicate of EV2
        {
          id: EV2,
          pubkey: P2,
          created_at: 200,
          tags: [["e", EV1, "", "root", P1]],
        },
      ];

      expect(resolveGameThreadFromEvents(events)).toEqual({
        rootEventId: EV1,
        rootAuthor: P1,
        lastEventId: EV3,
        lastAuthor: P1,
        lastCreatedAt: 300,
        postCount: 3,
        lastEventByAuthor: {
          [P1]: { eventId: EV3, createdAt: 300 },
          [P2]: { eventId: EV2, createdAt: 200 },
        },
      });
    });

    it("preserves an external root if Turn 1 replied to an existing note", () => {
      const events: ThreadEventLike[] = [
        {
          id: EV1,
          pubkey: P1,
          created_at: 100,
          tags: [["e", EXT, "wss://relay.damus.io", "root", P3]],
        },
        {
          id: EV2,
          pubkey: P2,
          created_at: 200,
          tags: [
            ["e", EXT, "wss://relay.damus.io", "root", P3],
            ["e", EV1, "wss://relay.damus.io", "reply", P1],
          ],
        },
      ];

      expect(resolveGameThreadFromEvents(events)).toEqual({
        rootEventId: EXT,
        rootAuthor: P3,
        lastEventId: EV2,
        lastAuthor: P2,
        lastCreatedAt: 200,
        postCount: 2,
        relayHint: "wss://relay.damus.io",
        lastEventByAuthor: {
          [P1]: { eventId: EV1, createdAt: 100 },
          [P2]: { eventId: EV2, createdAt: 200 },
          [P3]: { eventId: EXT, createdAt: 0 },
        },
      });
    });

    it("does not let a later manual external reply hijack an existing top-level root", () => {
      const events: ThreadEventLike[] = [
        {
          id: EV1,
          pubkey: P1,
          created_at: 100,
          tags: [["t", "wordswithzaps"]],
        },
        {
          id: EV2,
          pubkey: P2,
          created_at: 200,
          tags: [["e", EXT, "", "root", P3]],
        },
      ];

      const state = resolveGameThreadFromEvents(events);
      expect(state?.rootEventId).toBe(EV1);
      // It belongs to another thread, so the next turn doesn't answer it.
      expect(state?.lastEventId).toBe(EV1);
      expect(state?.postCount).toBe(2);
    });

    it("orders replies after parents even with identical timestamps or minor clock skew", () => {
      const rootId = "f".repeat(64);
      const reply1Id = "0".repeat(64);
      const reply2Id = "1".repeat(64);
      const events: ThreadEventLike[] = [
        {
          id: reply2Id,
          pubkey: P1,
          created_at: 99, // Clock skewed 1s behind root
          tags: [
            ["e", rootId, "", "root", P1],
            ["e", reply1Id, "", "reply", P2],
          ],
        },
        {
          id: rootId,
          pubkey: P1,
          created_at: 100,
          tags: [["t", "wordswithzaps"]],
        },
        {
          id: reply1Id,
          pubkey: P2,
          created_at: 100, // Same second as root, smaller hex ID
          tags: [["e", rootId, "", "root", P1]],
        },
      ];

      const state = resolveGameThreadFromEvents(events);
      expect(state?.rootEventId).toBe(rootId);
      expect(state?.lastEventId).toBe(reply2Id);
      expect(state?.postCount).toBe(3);
    });
  });

  describe("getLastAuthorEventId", () => {
    it("returns an author's latest thread post even when another player posted after them", () => {
      const state = resolveGameThreadFromEvents([
        { id: EV1, pubkey: P1, created_at: 100, tags: [["t", "wordswithzaps"]] },
        { id: EV2, pubkey: P2, created_at: 200, tags: [["e", EV1, "", "root", P1]] },
        {
          id: EV3,
          pubkey: P1,
          created_at: 300,
          tags: [
            ["e", EV1, "", "root", P1],
            ["e", EV2, "", "reply", P2],
          ],
        },
      ]);
      expect(getLastAuthorEventId(state, P2)).toBe(EV2);
      expect(getLastAuthorEventId(state, P1)).toBe(EV3);
      expect(getLastAuthorEventId(state, P3)).toBeUndefined();
    });

    it("falls back to rootAuthor/lastAuthor for legacy cached thread states without lastEventByAuthor", () => {
      const legacy = {
        rootEventId: EV1,
        rootAuthor: P2,
        lastEventId: EV2,
        lastAuthor: P1,
        lastCreatedAt: 200,
        postCount: 2,
      };
      expect(getLastAuthorEventId(legacy, P1)).toBe(EV2);
      expect(getLastAuthorEventId(legacy, P2)).toBe(EV1);
      expect(getLastAuthorEventId(legacy, P3)).toBeUndefined();
      expect(getLastAuthorEventId(null, P2)).toBeUndefined();
    });
  });

  describe("getFreshOpponentZapTarget", () => {
    it("targets the opponent's note when it is newer than ours and not yet zapped", () => {
      const thread = resolveGameThreadFromEvents([
        { id: EV1, pubkey: P1, created_at: 100, tags: [] },
        {
          id: EV2,
          pubkey: P2,
          created_at: 200,
          tags: [["e", EV1, "", "root", P1]],
        },
      ]);

      expect(
        getFreshOpponentZapTarget({
          thread,
          opponentPubkey: P2,
          myPubkey: P1,
          alreadyZappedEventIds: {},
        }),
      ).toBe(EV2);
    });

    it("falls back to a profile zap when we already zapped the opponent's latest note", () => {
      const thread = resolveGameThreadFromEvents([
        { id: EV1, pubkey: P2, created_at: 100, tags: [] },
      ]);

      expect(
        getFreshOpponentZapTarget({
          thread,
          opponentPubkey: P2,
          myPubkey: P1,
          alreadyZappedEventIds: { [EV1]: 84 },
        }),
      ).toBeUndefined();
      expect(
        getFreshOpponentZapTarget({
          thread,
          opponentPubkey: P2,
          myPubkey: P1,
          alreadyZappedEventIds: new Set([EV1]),
        }),
      ).toBeUndefined();
    });

    it("falls back to a profile zap when we have already posted a newer note than the opponent", () => {
      const thread = resolveGameThreadFromEvents([
        { id: EV1, pubkey: P2, created_at: 100, tags: [] },
        {
          id: EV2,
          pubkey: P1,
          created_at: 200,
          tags: [["e", EV1, "", "root", P2]],
        },
      ]);

      expect(
        getFreshOpponentZapTarget({
          thread,
          opponentPubkey: P2,
          myPubkey: P1,
          alreadyZappedEventIds: {},
        }),
      ).toBeUndefined();
    });

    it("handles same-second replies using lastAuthor and keeps opponent's note fresh when a third party replies", () => {
      const sameSecondReplyByMe = resolveGameThreadFromEvents([
        { id: EV1, pubkey: P2, created_at: 100, tags: [] },
        {
          id: EV2,
          pubkey: P1,
          created_at: 100,
          tags: [["e", EV1, "", "root", P2]],
        },
      ]);
      expect(
        getFreshOpponentZapTarget({
          thread: sameSecondReplyByMe,
          opponentPubkey: P2,
          myPubkey: P1,
        }),
      ).toBeUndefined();

      const withSpectator = resolveGameThreadFromEvents([
        { id: EV1, pubkey: P1, created_at: 100, tags: [] },
        {
          id: EV2,
          pubkey: P2,
          created_at: 200,
          tags: [["e", EV1, "", "root", P1]],
        },
        {
          id: EV3,
          pubkey: P3,
          created_at: 250,
          tags: [
            ["e", EV1, "", "root", P1],
            ["e", EV2, "", "reply", P2],
          ],
        },
      ]);
      expect(
        getFreshOpponentZapTarget({
          thread: withSpectator,
          opponentPubkey: P2,
          myPubkey: P1,
        }),
      ).toBe(EV2);
    });
  });

  describe("buildGameThreadTags", () => {
    const gameAddress = getGameThreadAddress("g1", P1);

    it("never p-tags the poster and tags hashtags", () => {
      const tags = buildGameThreadTags({
        gameAddress,
        recipientPubkey: P2,
        selfPubkey: P1,
        text: "GG #Rematch #WordsWithZaps",
        thread: {
          rootEventId: EV1,
          rootAuthor: P1,
          lastEventId: EV2,
          lastAuthor: P2,
          lastCreatedAt: 200,
          postCount: 2,
          relayHint: "http://not-a-relay",
        },
      });
      expect(tags).toEqual([
        ["e", EV1, "", "root", P1],
        ["e", EV2, "", "reply", P2],
        ["a", gameAddress],
        ["p", P2],
        ["t", "wordswithzaps"],
        ["t", "rematch"],
        ["client", "Words With Zaps"],
      ]);
    });

    it("builds top-level post tags when no thread exists yet", () => {
      const tags = buildGameThreadTags({
        gameAddress,
        recipientPubkey: P2,
        thread: null,
      });
      expect(tags).toEqual([
        ["a", gameAddress],
        ["p", P2],
        ["t", "wordswithzaps"],
        ["client", "Words With Zaps"],
      ]);
    });

    it("adds only a root e-tag when replying directly to the root note", () => {
      const tags = buildGameThreadTags({
        gameAddress,
        recipientPubkey: P1,
        thread: {
          rootEventId: EV1,
          rootAuthor: P1,
          lastEventId: EV1,
          lastAuthor: P1,
          lastCreatedAt: 100,
          postCount: 1,
          relayHint: "wss://relay.damus.io",
        },
      });

      expect(tags).toEqual([
        ["e", EV1, "wss://relay.damus.io", "root", P1],
        ["a", gameAddress],
        ["p", P1],
        ["t", "wordswithzaps"],
        ["client", "Words With Zaps"],
      ]);
    });

    it("adds both root and reply e-tags and deduplicates p-tags on turn 3+", () => {
      const tags = buildGameThreadTags({
        gameAddress,
        recipientPubkey: P2,
        thread: {
          rootEventId: EV1,
          rootAuthor: P1,
          lastEventId: EV2,
          lastAuthor: P2,
          lastCreatedAt: 200,
          postCount: 2,
          relayHint: "wss://relay.damus.io",
        },
      });

      expect(tags).toEqual([
        ["e", EV1, "wss://relay.damus.io", "root", P1],
        ["e", EV2, "wss://relay.damus.io", "reply", P2],
        ["a", gameAddress],
        ["p", P1],
        ["p", P2],
        ["t", "wordswithzaps"],
        ["client", "Words With Zaps"],
      ]);
    });
  });

  describe("publishShareMessage public-thread chain", () => {
    it("starts a thread on turn 1, replies to root on turn 2, and chains root+reply on turn 3", async () => {
      const gameContext = { gameId: "game-abc", playerOne: P1, playerTwo: P2 };
      const expectedAddr = getGameThreadAddress("game-abc", P1);

      // Turn 1 (P1) — no thread yet
      mockGetCurrentUser.mockReturnValue({ pubkey: P1 });
      const res1 = await publishShareMessage({
        text: "Turn 1 move",
        shareMode: "public-thread",
        recipientPubkey: P2,
        gameContext,
      });

      expect(res1.eventId).toBe(EV1);
      expect(res1.thread?.rootEventId).toBe(EV1);
      expect(res1.thread?.lastEventId).toBe(EV1);
      expect(res1.thread?.postCount).toBe(1);
      expect(mockCreateEvent).toHaveBeenNthCalledWith(1, 1, "Turn 1 move", [
        ["a", expectedAddr],
        ["p", P2],
        ["t", "wordswithzaps"],
        ["client", "Words With Zaps"],
      ]);

      // Turn 2 (P2) — replies to Turn 1 root
      mockGetCurrentUser.mockReturnValue({ pubkey: P2 });
      const res2 = await publishShareMessage({
        text: "Turn 2 move",
        shareMode: "public-thread",
        recipientPubkey: P1,
        gameContext,
        gameThread: res1.thread,
      });

      expect(res2.eventId).toBe(EV2);
      expect(res2.thread?.rootEventId).toBe(EV1);
      expect(res2.thread?.lastEventId).toBe(EV2);
      expect(res2.thread?.postCount).toBe(2);
      expect(mockCreateEvent).toHaveBeenNthCalledWith(2, 1, "Turn 2 move", [
        ["e", EV1, "wss://relay.damus.io", "root", P1],
        ["a", expectedAddr],
        ["p", P1],
        ["t", "wordswithzaps"],
        ["client", "Words With Zaps"],
      ]);

      // Turn 3 (P1) — replies with root=Turn 1 and reply=Turn 2
      mockGetCurrentUser.mockReturnValue({ pubkey: P1 });
      const res3 = await publishShareMessage({
        text: "Turn 3 move",
        shareMode: "public-thread",
        recipientPubkey: P2,
        gameContext,
        gameThread: res2.thread,
      });

      expect(res3.eventId).toBe(EV3);
      expect(res3.thread?.rootEventId).toBe(EV1);
      expect(res3.thread?.lastEventId).toBe(EV3);
      expect(res3.thread?.postCount).toBe(3);
      expect(mockCreateEvent).toHaveBeenNthCalledWith(3, 1, "Turn 3 move", [
        ["e", EV1, "wss://relay.damus.io", "root", P1],
        ["e", EV2, "wss://relay.damus.io", "reply", P2],
        ["a", expectedAddr],
        // P1 is posting, so P1 is not p-tagged in their own post.
        ["p", P2],
        ["t", "wordswithzaps"],
        ["client", "Words With Zaps"],
      ]);

      // Cached state matches Turn 3
      expect(getCachedGameThread("game-abc")?.lastEventId).toBe(EV3);
      expect(getCachedGameThread("game-abc")?.postCount).toBe(3);
    });
  });

  it("adds a NIP-92 imeta tag when the post carries the move image", async () => {
    mockGetCurrentUser.mockReturnValue({ pubkey: P1 });
    const media = {
      url: "https://npub.blossom.band/abc.png",
      sha256: "a".repeat(64),
      size: 1234,
      mime: "image/png",
      dim: "1200x630",
      alt: "P1 played ZAP for 34 points",
    };
    await publishShareMessage({
      text: "Turn 1 move https://npub.blossom.band/abc.png",
      shareMode: "public-thread",
      recipientPubkey: P2,
      gameContext: { gameId: "game-img", playerOne: P1, playerTwo: P2 },
      media,
    });
    const calls = mockCreateEvent.mock.calls;
    const tags = calls[calls.length - 1][2] as string[][];
    expect(tags[tags.length - 1]).toEqual([
      "imeta",
      "url https://npub.blossom.band/abc.png",
      "m image/png",
      `x ${"a".repeat(64)}`,
      "size 1234",
      "dim 1200x630",
      "alt P1 played ZAP for 34 points",
    ]);
  });
});
