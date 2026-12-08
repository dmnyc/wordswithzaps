import { describe, it, expect, afterEach, vi } from "vitest";
import { NDKPrivateKeySigner } from "@nostr-dev-kit/ndk";
import {
  parseNip65RelayList,
  mergeRelayUrls,
  normalizeRelayUrl,
  getExpandedRelayList,
  initializeNDK,
  getNDK,
  disconnect,
  generateKeypair,
} from "../../src/nostr/client";
import { validateStateTransition } from "../../src/nostr/NostrSync";
import {
  hasNip44Support,
  encryptGameState,
  decryptGameState,
  encryptDirectMessage,
  decryptDirectMessage,
} from "../../src/nostr/encryption";
import { DEFAULT_RELAYS, METADATA_RELAYS } from "../../src/types/nostr";
import type { GameState } from "../../src/types/game";
import { RACK_SIZE } from "../../src/engine/constants";

function makeBaseGameState(overrides?: Partial<GameState>): GameState {
  return {
    meta: {
      gameId: "game-123",
      playerOne: "pk_p1",
      playerTwo: "pk_p2",
      status: "active",
      ...(overrides?.meta || {}),
    },
    turn: {
      index: 0,
      activePlayer: "pk_p1",
      timestamp: 1700000000,
      lastMoveHash: "genesis",
      ...(overrides?.turn || {}),
    },
    board: overrides?.board ?? {},
    tileBag: overrides?.tileBag ?? Array(92).fill("A"),
    scoring: overrides?.scoring ?? {
      p1Score: 0,
      p2Score: 0,
      history: [],
    },
  };
}

describe("Relay configuration & NIP-65 parsing", () => {
  it("keeps metadata-only relays out of DEFAULT_RELAYS", () => {
    expect(DEFAULT_RELAYS).not.toContain("wss://purplepag.es");
    expect(METADATA_RELAYS).toContain("wss://purplepag.es");
  });

  it("normalizes and deduplicates relay URLs", () => {
    expect(normalizeRelayUrl("  WSS://Relay.Damus.IO/// ")).toBe(
      "wss://relay.damus.io",
    );
    expect(normalizeRelayUrl("WS://LocalHost:8080/")).toBe(
      "ws://localhost:8080",
    );
    const merged = mergeRelayUrls(
      ["wss://relay.damus.io/", "wss://nos.lol"],
      undefined,
      ["WSS://RELAY.DAMUS.IO", "wss://relay.primal.net/", "https://bad.io"],
      ["wss://", "", "ws://localhost:7777/"],
    );
    expect(merged).toEqual([
      "wss://relay.damus.io",
      "wss://nos.lol",
      "wss://relay.primal.net",
      "ws://localhost:7777",
    ]);
  });

  it("parses NIP-65 read, write, and unmarked tags accurately", () => {
    const tags: string[][] = [
      ["r", "wss://both.relay.io/"],
      ["r", "wss://inbox.relay.io/", "read"],
      ["r", "wss://outbox.relay.io", "WRITE"],
      ["r", "wss://inbox.relay.io", "read"], // duplicate
      ["r", "https://not-a-ws-relay.example"], // invalid scheme
      ["p", "some-pubkey"], // non-r tag
      ["r", "wss://unknown-marker.io", "invalid"], // unknown marker
    ];

    const parsed = parseNip65RelayList(tags);

    expect(parsed.read).toEqual([
      "wss://both.relay.io",
      "wss://inbox.relay.io",
    ]);
    expect(parsed.write).toEqual([
      "wss://both.relay.io",
      "wss://outbox.relay.io",
    ]);
    expect(parsed.all).toEqual([
      "wss://both.relay.io",
      "wss://inbox.relay.io",
      "wss://outbox.relay.io",
    ]);
  });

  it("handles parseNip65RelayList edge cases (empty, malformed, whitespace markers, split read/write)", () => {
    expect(parseNip65RelayList([])).toEqual({ read: [], write: [], all: [] });

    const tags: string[][] = [
      [],
      ["r"],
      ["r", ""],
      ["r", "wss://"], // strips slashes -> invalid scheme
      ["r", "wss://empty-marker.io/", ""],
      ["r", "wss://space-marker.io", "   "],
      ["r", "wss://split.relay.io/", " Read "],
      ["r", "WSS://SPLIT.RELAY.IO", "write"],
      ["r", "ws://local.relay:8080/", "read"],
    ];

    const parsed = parseNip65RelayList(tags);

    expect(parsed.read).toEqual([
      "wss://empty-marker.io",
      "wss://space-marker.io",
      "wss://split.relay.io",
      "ws://local.relay:8080",
    ]);
    expect(parsed.write).toEqual([
      "wss://empty-marker.io",
      "wss://space-marker.io",
      "wss://split.relay.io",
    ]);
    expect(parsed.all).toEqual([
      "wss://empty-marker.io",
      "wss://space-marker.io",
      "wss://split.relay.io",
      "ws://local.relay:8080",
    ]);
  });

  it("pins core game relays, prioritizes user relays, ignores invalid URLs, and respects maxRelays", () => {
    const expanded = getExpandedRelayList(
      [
        "https://not-ws.example",
        "wss://user-inbox.example/",
        "WSS://RELAY.DAMUS.IO/", // already pinned
        "wss://user-outbox.example",
      ],
      6,
    );

    expect(expanded.slice(0, 3)).toEqual([
      "wss://relay.damus.io",
      "wss://relay.primal.net",
      "wss://nos.lol",
    ]);
    expect(expanded).toContain("wss://user-inbox.example");
    expect(expanded).toContain("wss://user-outbox.example");
    expect(expanded).not.toContain("https://not-ws.example");
    expect(expanded).toHaveLength(6);

    const capped = getExpandedRelayList(
      Array.from({ length: 20 }, (_, i) => `wss://r${i}.example`),
      5,
    );
    expect(capped).toHaveLength(5);
    expect(capped.slice(0, 3)).toEqual([
      "wss://relay.damus.io",
      "wss://relay.primal.net",
      "wss://nos.lol",
    ]);
  });
});

describe("validateStateTransition", () => {
  it("accepts a valid turn transition by the active player", () => {
    const current = makeBaseGameState();
    const next = makeBaseGameState({
      turn: {
        index: 1,
        activePlayer: "pk_p2",
        timestamp: 1700000100,
        lastMoveHash: "evt-0",
      },
      board: { "7,7": { letter: "A", isBlank: false } },
      tileBag: Array(91).fill("A"),
      scoring: {
        p1Score: 2,
        p2Score: 0,
        history: [
          {
            player: "pk_p1",
            word: "A",
            score: 2,
            coords: ["7,7"],
          },
        ],
      },
    });

    const result = validateStateTransition(current, next, "pk_p1", "evt-0");
    expect(result.valid).toBe(true);
  });

  it("accepts a normal turn transition when expectedPreviousEventId is empty", () => {
    const current = makeBaseGameState();
    const next = makeBaseGameState({
      turn: {
        index: 1,
        activePlayer: "pk_p2",
        timestamp: 1700000100,
        lastMoveHash: "any-hash",
      },
    });

    const result = validateStateTransition(current, next, "pk_p1", "");
    expect(result.valid).toBe(true);
  });

  it("rejects moves authored by non-participants", () => {
    const current = makeBaseGameState();
    const next = makeBaseGameState({
      turn: {
        index: 1,
        activePlayer: "pk_p2",
        timestamp: 1700000100,
        lastMoveHash: "evt-0",
      },
    });

    const result = validateStateTransition(
      current,
      next,
      "pk_intruder",
      "evt-0",
    );
    expect(result.valid).toBe(false);
    expect(result.error).toContain("Unauthorized author");
  });

  it("rejects normal turns authored by the inactive player", () => {
    const current = makeBaseGameState();
    const next = makeBaseGameState({
      turn: {
        index: 1,
        activePlayer: "pk_p2",
        timestamp: 1700000100,
        lastMoveHash: "evt-0",
      },
    });

    const result = validateStateTransition(current, next, "pk_p2", "evt-0");
    expect(result.valid).toBe(false);
    expect(result.error).toContain("Wrong player");
  });

  it("rejects turn index regressions and jumps", () => {
    const current = makeBaseGameState({
      turn: {
        index: 3,
        activePlayer: "pk_p2",
        timestamp: 1700000300,
        lastMoveHash: "evt-2",
      },
    });

    const sameTurn = makeBaseGameState({
      turn: {
        index: 3,
        activePlayer: "pk_p1",
        timestamp: 1700000400,
        lastMoveHash: "evt-3",
      },
    });
    const skippedTurn = makeBaseGameState({
      turn: {
        index: 5,
        activePlayer: "pk_p1",
        timestamp: 1700000400,
        lastMoveHash: "evt-3",
      },
    });

    expect(
      validateStateTransition(current, sameTurn, "pk_p2", "evt-3").valid,
    ).toBe(false);
    expect(
      validateStateTransition(current, skippedTurn, "pk_p2", "evt-3").valid,
    ).toBe(false);
  });

  it("rejects mismatched lastMoveHash", () => {
    const current = makeBaseGameState();
    const next = makeBaseGameState({
      turn: {
        index: 1,
        activePlayer: "pk_p2",
        timestamp: 1700000100,
        lastMoveHash: "wrong-hash",
      },
    });

    const result = validateStateTransition(current, next, "pk_p1", "evt-0");
    expect(result.valid).toBe(false);
    expect(result.error).toContain("Invalid lastMoveHash");
  });

  it("allows Player 2 initial 7-tile rack draw without advancing the turn", () => {
    const current = makeBaseGameState({
      turn: {
        index: 1,
        activePlayer: "pk_p2",
        timestamp: 1700000100,
        lastMoveHash: "evt-0",
      },
      board: { "7,7": { letter: "H", isBlank: false } },
      tileBag: Array(91).fill("A"),
      scoring: {
        p1Score: 8,
        p2Score: 0,
        history: [
          {
            player: "pk_p1",
            word: "HI",
            score: 8,
            coords: ["7,7", "8,7"],
          },
        ],
      },
    });

    const afterP2Draw = makeBaseGameState({
      ...current,
      tileBag: Array(91 - RACK_SIZE).fill("A"),
    });

    const result = validateStateTransition(
      current,
      afterP2Draw,
      "pk_p2",
      "evt-1",
    );
    expect(result.valid).toBe(true);
  });

  it("allows Player 2 initial draw at turn 0 before Player 1 moves", () => {
    const current = makeBaseGameState({
      tileBag: Array(92).fill("A"),
    });
    const afterP2Draw = makeBaseGameState({
      ...current,
      tileBag: Array(92 - RACK_SIZE).fill("A"),
    });

    expect(
      validateStateTransition(current, afterP2Draw, "pk_p2", "evt-0").valid,
    ).toBe(true);
  });

  it("rejects Player 2 initial draw when bag delta, board, history, or author is invalid", () => {
    const current = makeBaseGameState({
      turn: {
        index: 1,
        activePlayer: "pk_p2",
        timestamp: 1700000100,
        lastMoveHash: "evt-0",
      },
      board: { "7,7": { letter: "H", isBlank: false } },
      tileBag: Array(91).fill("A"),
      scoring: {
        p1Score: 8,
        p2Score: 0,
        history: [
          {
            player: "pk_p1",
            word: "HI",
            score: 8,
            coords: ["7,7", "8,7"],
          },
        ],
      },
    });

    // Wrong bag size delta (drew 6 instead of 7)
    const wrongBagDelta = makeBaseGameState({
      ...current,
      tileBag: Array(91 - (RACK_SIZE - 1)).fill("A"),
    });
    expect(
      validateStateTransition(current, wrongBagDelta, "pk_p2", "evt-1").valid,
    ).toBe(false);

    // Board mutated during P2 draw
    const mutatedBoard = makeBaseGameState({
      ...current,
      board: {
        ...current.board,
        "8,7": { letter: "I", isBlank: false },
      },
      tileBag: Array(91 - RACK_SIZE).fill("A"),
    });
    expect(
      validateStateTransition(current, mutatedBoard, "pk_p2", "evt-1").valid,
    ).toBe(false);

    // History mutated during P2 draw
    const mutatedHistory = makeBaseGameState({
      ...current,
      tileBag: Array(91 - RACK_SIZE).fill("A"),
      scoring: {
        ...current.scoring,
        history: [
          ...current.scoring.history,
          { player: "pk_p2", word: "(PASS)", score: 0, coords: [] },
        ],
      },
    });
    expect(
      validateStateTransition(current, mutatedHistory, "pk_p2", "evt-1").valid,
    ).toBe(false);

    // Player 1 attempting a same-turn 7-tile draw
    const validDelta = makeBaseGameState({
      ...current,
      tileBag: Array(91 - RACK_SIZE).fill("A"),
    });
    expect(
      validateStateTransition(current, validDelta, "pk_p1", "evt-1").valid,
    ).toBe(false);

    // Status changed to completed during same-turn draw
    const statusChanged = makeBaseGameState({
      ...current,
      meta: { ...current.meta, status: "completed", winner: "pk_p2" },
      tileBag: Array(91 - RACK_SIZE).fill("A"),
    });
    expect(
      validateStateTransition(current, statusChanged, "pk_p2", "evt-1").valid,
    ).toBe(false);
  });

  it("allows active player to transition an active game to completed on a normal move", () => {
    const current = makeBaseGameState({
      turn: {
        index: 10,
        activePlayer: "pk_p1",
        timestamp: 1700001000,
        lastMoveHash: "evt-9",
      },
      tileBag: [],
    });

    const completed = makeBaseGameState({
      ...current,
      meta: { ...current.meta, status: "completed", winner: "pk_p1" },
      turn: {
        index: 11,
        activePlayer: "pk_p2",
        timestamp: 1700001100,
        lastMoveHash: "evt-10",
      },
    });

    expect(
      validateStateTransition(current, completed, "pk_p1", "evt-10").valid,
    ).toBe(true);
    // Inactive player cannot end the game as completed on opponent's turn
    expect(
      validateStateTransition(current, completed, "pk_p2", "evt-10").valid,
    ).toBe(false);
  });

  it("allows either player to abandon an active game, but only creator to delete", () => {
    const current = makeBaseGameState();
    const abandonedByP1 = makeBaseGameState({
      meta: { ...current.meta, status: "abandoned", winner: "pk_p2" },
    });
    const abandonedByP2 = makeBaseGameState({
      meta: { ...current.meta, status: "abandoned", winner: "pk_p1" },
    });
    const deleted = makeBaseGameState({
      meta: { ...current.meta, status: "deleted" },
    });

    expect(
      validateStateTransition(current, abandonedByP1, "pk_p1", "evt-0").valid,
    ).toBe(true);
    expect(
      validateStateTransition(current, abandonedByP2, "pk_p2", "evt-0").valid,
    ).toBe(true);
    expect(
      validateStateTransition(current, deleted, "pk_p1", "evt-0").valid,
    ).toBe(true);
    expect(
      validateStateTransition(current, deleted, "pk_p2", "evt-0").valid,
    ).toBe(false);
    expect(
      validateStateTransition(current, abandonedByP2, "pk_intruder", "evt-0")
        .valid,
    ).toBe(false);
  });

  it("rejects same-turn abandon or delete transitions on already-completed games", () => {
    const completed = makeBaseGameState({
      meta: {
        gameId: "game-123",
        playerOne: "pk_p1",
        playerTwo: "pk_p2",
        status: "completed",
        winner: "pk_p1",
      },
    });
    const abandoned = makeBaseGameState({
      meta: { ...completed.meta, status: "abandoned" },
    });
    const deleted = makeBaseGameState({
      meta: { ...completed.meta, status: "deleted" },
    });

    expect(
      validateStateTransition(completed, abandoned, "pk_p2", "evt-0").valid,
    ).toBe(false);
    expect(
      validateStateTransition(completed, deleted, "pk_p1", "evt-0").valid,
    ).toBe(false);
  });
});

describe("Signer-matched NIP-44 / NIP-04 encryption", () => {
  afterEach(() => {
    disconnect();
  });

  it("encrypts and decrypts game state with NDKPrivateKeySigner using NIP-44", async () => {
    await initializeNDK({ autoConnect: false, relays: [] });
    const ndk = getNDK();

    const p1 = generateKeypair();
    const p2 = generateKeypair();

    ndk.signer = new NDKPrivateKeySigner(p1.secretKeyHex);
    expect(hasNip44Support()).toBe(true);

    const payload = { hello: "world", score: 42 };
    const ciphertext = await encryptGameState(p2.pubkey, payload);

    // Switch to player 2's private key signer and decrypt
    ndk.signer = new NDKPrivateKeySigner(p2.secretKeyHex);
    const decrypted = await decryptGameState<typeof payload>(
      p1.pubkey,
      ciphertext,
    );
    expect(decrypted).toEqual(payload);
  });

  it("routes NIP-44 and NIP-04 calls through an active NIP-46-style NDKSigner", async () => {
    await initializeNDK({ autoConnect: false, relays: [] });
    const ndk = getNDK();

    const encryptMock = vi.fn(
      async (
        recipient: { pubkey: string },
        value: string,
        scheme?: "nip44" | "nip04",
      ) => `${scheme}:${recipient.pubkey}:${value}`,
    );
    const decryptMock = vi.fn(
      async (
        sender: { pubkey: string },
        value: string,
        scheme?: "nip44" | "nip04",
      ) => `${scheme}-plain:${sender.pubkey}:${value}`,
    );

    const mockUser = ndk.getUser({ pubkey: "pk_me" });
    ndk.signer = {
      pubkey: "pk_me",
      userSync: mockUser,
      user: async () => mockUser,
      blockUntilReady: async () => mockUser,
      encrypt: encryptMock,
      decrypt: decryptMock,
    } as unknown as NonNullable<typeof ndk.signer>;

    expect(hasNip44Support()).toBe(true);

    const encryptedState = await encryptGameState("pk_peer", { turn: 1 });
    expect(encryptedState).toBe('nip44:pk_peer:{"turn":1}');
    expect(encryptMock).toHaveBeenCalledWith(
      expect.objectContaining({ pubkey: "pk_peer" }),
      '{"turn":1}',
      "nip44",
    );

    const encryptedDm = await encryptDirectMessage("pk_peer", "hi");
    expect(encryptedDm).toBe("nip04:pk_peer:hi");
    expect(encryptMock).toHaveBeenCalledWith(
      expect.objectContaining({ pubkey: "pk_peer" }),
      "hi",
      "nip04",
    );

    const decryptedDm = await decryptDirectMessage("pk_peer", "cipher");
    expect(decryptedDm).toBe("nip04-plain:pk_peer:cipher");
    expect(decryptMock).toHaveBeenCalledWith(
      expect.objectContaining({ pubkey: "pk_peer" }),
      "cipher",
      "nip04",
    );
  });

  it("reports no NIP-44 support when disconnected with no window.nostr", async () => {
    await initializeNDK({ autoConnect: false, relays: [] });
    disconnect();
    expect(hasNip44Support()).toBe(false);
  });
});
