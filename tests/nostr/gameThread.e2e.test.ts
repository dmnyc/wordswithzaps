import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { nip19 } from "nostr-tools";
import { verifyEvent, type VerifiedEvent } from "nostr-tools/pure";
import { DummyNostrRelay } from "../helpers/dummyRelay";

// Shared mutable relay list so all client/share calls talk ONLY to the local dummy relay
const { dummyRelays } = vi.hoisted(() => ({
  dummyRelays: [] as string[],
}));

vi.mock("../../src/types/nostr", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/types/nostr")>();
  return {
    ...actual,
    DEFAULT_RELAYS: dummyRelays,
    METADATA_RELAYS: dummyRelays,
  };
});

import {
  clearRelayCache,
  connectWithPrivateKey,
  createEvent,
  disconnect,
  ensureNDK,
  generateKeypair,
  initializeNDK,
  publishEvent,
} from "../../src/nostr/client";
import {
  clearGameThreadCache,
  fetchGameThread,
  getGameThreadAddress,
  publishShareMessage,
} from "../../src/nostr/share";

describe("Game thread E2E against local dummy Nostr relay", () => {
  const relay = new DummyNostrRelay();
  let relayUrl = "";

  beforeAll(async () => {
    relayUrl = await relay.start();
    dummyRelays.splice(0, dummyRelays.length, relayUrl);
    await initializeNDK({ relays: [relayUrl], autoConnect: true });
    await ensureNDK();
  }, 15000);

  afterAll(async () => {
    disconnect();
    await relay.close();
  });

  beforeEach(() => {
    relay.clear();
    clearGameThreadCache();
    clearRelayCache();
  });

  it("chains Turn 1 -> Turn 2 -> Turn 3 -> Nudge -> Game Over across two players over real WebSockets", async () => {
    const p1 = generateKeypair();
    const p2 = generateKeypair();
    const gameId = "e2e-game-001";
    const gameContext = {
      gameId,
      playerOne: p1.pubkey,
      playerTwo: p2.pubkey,
    };
    const expectedAddr = getGameThreadAddress(gameId, p1.pubkey);

    // --- Turn 1: Player 1 starts the game thread ---
    await connectWithPrivateKey(p1.secretKeyHex);
    const turn1 = await publishShareMessage({
      text: `I'm challenging nostr:${p2.npub} to play #WordsWithZaps.\n\nI just played ZAPS for 34 points.`,
      shareMode: "public-thread",
      recipientPubkey: p2.pubkey,
      gameContext,
    });

    expect(turn1.eventId).toMatch(/^[0-9a-f]{64}$/);
    expect(turn1.thread?.rootEventId).toBe(turn1.eventId);
    expect(turn1.thread?.lastEventId).toBe(turn1.eventId);
    expect(turn1.thread?.postCount).toBe(1);

    const turn1Event = relay.events.find((e) => e.id === turn1.eventId);
    expect(turn1Event).toBeDefined();
    expect(verifyEvent(turn1Event as VerifiedEvent)).toBe(true);
    expect(turn1Event!.kind).toBe(1);
    expect(turn1Event!.pubkey).toBe(p1.pubkey);
    expect(turn1Event!.tags).toContainEqual(["a", expectedAddr]);
    expect(turn1Event!.tags).toContainEqual(["p", p2.pubkey]);
    expect(turn1Event!.tags.filter((t) => t[0] === "e")).toHaveLength(0);

    // --- Turn 2: Player 2 opens on a separate device (empty local cache) ---
    clearGameThreadCache();
    await connectWithPrivateKey(p2.secretKeyHex);

    const p2Discovered = await fetchGameThread(gameContext);
    expect(p2Discovered).not.toBeNull();
    expect(p2Discovered!.rootEventId).toBe(turn1.eventId);
    expect(p2Discovered!.rootAuthor).toBe(p1.pubkey);
    expect(p2Discovered!.lastEventId).toBe(turn1.eventId);
    expect(p2Discovered!.postCount).toBe(1);

    // Ensure the dummy relay actually received a #a query
    expect(
      relay.receivedRequests.some((req) =>
        req.filters.some(
          (f) => f.kinds?.includes(1) && f["#a"]?.includes(expectedAddr),
        ),
      ),
    ).toBe(true);

    const turn2 = await publishShareMessage({
      text: `I just played NOSTR for 18 points in #WordsWithZaps.\n\nIt's your turn, nostr:${p1.npub}!`,
      shareMode: "public-thread",
      recipientPubkey: p1.pubkey,
      gameContext,
      gameThread: p2Discovered,
    });

    expect(turn2.eventId).toMatch(/^[0-9a-f]{64}$/);
    expect(turn2.thread?.rootEventId).toBe(turn1.eventId);
    expect(turn2.thread?.lastEventId).toBe(turn2.eventId);
    expect(turn2.thread?.postCount).toBe(2);

    const turn2Event = relay.events.find((e) => e.id === turn2.eventId)!;
    expect(verifyEvent(turn2Event as VerifiedEvent)).toBe(true);
    expect(turn2Event.pubkey).toBe(p2.pubkey);
    // Direct reply to root: single e-tag with "root" marker
    const turn2ETags = turn2Event.tags.filter((t) => t[0] === "e");
    expect(turn2ETags).toHaveLength(1);
    expect(turn2ETags[0][1]).toBe(turn1.eventId);
    expect(turn2ETags[0][3]).toBe("root");
    expect(turn2ETags[0][4]).toBe(p1.pubkey);
    expect(turn2Event.tags).toContainEqual(["a", expectedAddr]);
    expect(turn2Event.tags).toContainEqual(["p", p1.pubkey]);

    // --- Turn 3: Player 1 discovers Turn 2 from relay (cleared cache) and replies ---
    clearGameThreadCache();
    await connectWithPrivateKey(p1.secretKeyHex);

    const turn3 = await publishShareMessage({
      text: `I just played SATS for 22 points in #WordsWithZaps.\n\nIt's your turn, nostr:${p2.npub}!`,
      shareMode: "public-thread",
      recipientPubkey: p2.pubkey,
      gameContext,
      // Intentionally omit gameThread to verify publishShareMessage auto-fetches from relay!
    });

    expect(turn3.thread?.rootEventId).toBe(turn1.eventId);
    expect(turn3.thread?.lastEventId).toBe(turn3.eventId);
    expect(turn3.thread?.postCount).toBe(3);

    const turn3Event = relay.events.find((e) => e.id === turn3.eventId)!;
    expect(verifyEvent(turn3Event as VerifiedEvent)).toBe(true);
    const turn3ETags = turn3Event.tags.filter((t) => t[0] === "e");
    expect(turn3ETags).toHaveLength(2);
    expect(turn3ETags[0][1]).toBe(turn1.eventId);
    expect(turn3ETags[0][3]).toBe("root");
    expect(turn3ETags[0][4]).toBe(p1.pubkey);
    expect(turn3ETags[1][1]).toBe(turn2.eventId);
    expect(turn3ETags[1][3]).toBe("reply");
    expect(turn3ETags[1][4]).toBe(p2.pubkey);
    expect(turn3Event.tags).toContainEqual(["a", expectedAddr]);

    // --- Lobby Nudge from Player 2 (cleared cache) ---
    clearGameThreadCache();
    await connectWithPrivateKey(p2.secretKeyHex);

    const nudge = await publishShareMessage({
      text: `Hey nostr:${p1.npub}, it's been 2 days. Don't forget to play your turn on #WordsWithZaps!`,
      shareMode: "public-thread",
      recipientPubkey: p1.pubkey,
      gameContext,
    });

    expect(nudge.thread?.rootEventId).toBe(turn1.eventId);
    expect(nudge.thread?.lastEventId).toBe(nudge.eventId);
    expect(nudge.thread?.postCount).toBe(4);

    const nudgeEvent = relay.events.find((e) => e.id === nudge.eventId)!;
    const nudgeETags = nudgeEvent.tags.filter((t) => t[0] === "e");
    expect(nudgeETags).toHaveLength(2);
    expect(nudgeETags[0][1]).toBe(turn1.eventId);
    expect(nudgeETags[0][3]).toBe("root");
    expect(nudgeETags[1][1]).toBe(turn3.eventId);
    expect(nudgeETags[1][3]).toBe("reply");

    // --- Game Over Result from Player 1 (cleared cache) ---
    clearGameThreadCache();
    await connectWithPrivateKey(p1.secretKeyHex);

    const result = await publishShareMessage({
      text: `I just won 312 to 290 against nostr:${p2.npub} in #WordsWithZaps!`,
      shareMode: "public-thread",
      recipientPubkey: p2.pubkey,
      gameContext,
    });

    expect(result.thread?.rootEventId).toBe(turn1.eventId);
    expect(result.thread?.lastEventId).toBe(result.eventId);
    expect(result.thread?.postCount).toBe(5);

    const resultEvent = relay.events.find((e) => e.id === result.eventId)!;
    const resultETags = resultEvent.tags.filter((t) => t[0] === "e");
    expect(resultETags).toHaveLength(2);
    expect(resultETags[0][1]).toBe(turn1.eventId);
    expect(resultETags[0][3]).toBe("root");
    expect(resultETags[1][1]).toBe(nudge.eventId);
    expect(resultETags[1][3]).toBe("reply");

    // All 5 kind 1 posts exist on relay, pass Schnorr verification, and share the game `a` tag
    const gameKind1Events = relay.events.filter(
      (e) =>
        e.kind === 1 &&
        e.tags.some((t) => t[0] === "a" && t[1] === expectedAddr),
    );
    expect(gameKind1Events).toHaveLength(5);
    expect(
      gameKind1Events.every((ev) => verifyEvent(ev as VerifiedEvent)),
    ).toBe(true);
  }, 15000);

  it("preserves an external challenge note as thread root when Turn 1 uses public-reply", async () => {
    const challenger = generateKeypair();
    const p1 = generateKeypair();
    const p2 = generateKeypair();
    const gameId = "e2e-ext-root-002";
    const gameContext = {
      gameId,
      playerOne: p1.pubkey,
      playerTwo: p2.pubkey,
    };

    // External user posts an open challenge note on the relay
    await connectWithPrivateKey(challenger.secretKeyHex);
    const challengeEvent = createEvent(1, "Who wants a game of #WordsWithZaps?", [
      ["t", "wordswithzaps"],
    ]);
    await publishEvent(challengeEvent);
    expect(challengeEvent.id).toMatch(/^[0-9a-f]{64}$/);

    const challengeNevent = nip19.neventEncode({
      id: challengeEvent.id,
      author: challenger.pubkey,
      relays: [relayUrl],
    });

    // Player 1 replies to that challenge note for Turn 1
    await connectWithPrivateKey(p1.secretKeyHex);
    const turn1 = await publishShareMessage({
      text: "Challenge accepted! Played QUIZ for 44 points.",
      shareMode: "public-reply",
      recipientPubkey: p2.pubkey,
      replyTo: challengeNevent,
      gameContext,
    });

    // Player 2 (no local cache) discovers the thread from the relay and replies via public-thread
    clearGameThreadCache();
    await connectWithPrivateKey(p2.secretKeyHex);
    const turn2 = await publishShareMessage({
      text: "Played ZEST for 28 points! Your turn.",
      shareMode: "public-thread",
      recipientPubkey: p1.pubkey,
      gameContext,
    });

    expect(turn2.thread?.rootEventId).toBe(challengeEvent.id);
    expect(turn2.thread?.rootAuthor).toBe(challenger.pubkey);
    expect(turn2.thread?.lastEventId).toBe(turn2.eventId);

    const turn2Event = relay.events.find((e) => e.id === turn2.eventId)!;
    const eTags = turn2Event.tags.filter((t) => t[0] === "e");
    expect(eTags).toHaveLength(2);
    expect(eTags[0][1]).toBe(challengeEvent.id);
    expect(eTags[0][3]).toBe("root");
    expect(eTags[0][4]).toBe(challenger.pubkey);
    expect(eTags[1][1]).toBe(turn1.eventId);
    expect(eTags[1][3]).toBe("reply");
    expect(eTags[1][4]).toBe(p1.pubkey);
  }, 15000);
});
