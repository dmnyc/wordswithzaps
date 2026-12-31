import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ME = "a".repeat(64);
const RITA = "b".repeat(64);
const m = vi.hoisted(() => ({
  subs: [] as { filter: Record<string, unknown>; relays?: string[]; onEvent: (e: unknown) => void; live: boolean }[],
  relaysLoaded: null as ((pubkey: string, relays: string[]) => void) | null,
  mine: [] as string[],
  writes: {} as Record<string, string[]>,
  games: [] as unknown[],
  gamesChanged: [] as (() => void)[],
}));
vi.mock("../../src/nostr/client", () => ({
  normalizeRelayUrl: (u: string) => u.replace(/\/$/, ""),
  getExpandedRelayList: (urls: string[]) => ["wss://relay.damus.io", ...urls],
  fetchUserRelayList: async () => m.mine,
  fetchUserWriteRelays: async (pk: string) => m.writes[pk] ?? [],
  prefetchUserRelays: async () => {},
  getDiscoveryRelayUrls: async () => [],
  fetchEvents: async () => [],
  onUserRelaysLoaded: (fn: typeof m.relaysLoaded) => {
    m.relaysLoaded = fn;
    return () => void (m.relaysLoaded = null);
  },
  subscribeToEvents: (
    filter: Record<string, unknown>,
    onEvent: (e: unknown) => void,
    _eose: unknown,
    options: { relayUrls?: string[] } = {},
  ) => {
    const sub = { filter, relays: options.relayUrls, onEvent, live: true };
    m.subs.push(sub);
    return { unsubscribe: () => void (sub.live = false) };
  },
}));
vi.mock("../../src/stores/userGamesStore", () => ({
  getUserGamesSnapshot: () => ({ games: m.games }),
  subscribeUserGames: (fn: () => void) => {
    m.gamesChanged.push(fn);
    return () => void (m.gamesChanged = m.gamesChanged.filter((f) => f !== fn));
  },
}));
vi.mock("../../src/stores/moderationStore", () => ({
  loadModeration: async () => {},
  clearModeration: () => {},
}));
vi.mock("../../src/nostr/share", () => ({ findGameIdForThreadRoot: () => undefined }));

import { extraRelaysFor, recentOpponents } from "../../src/nostr/bellRelays";
import { startSubscriptions, stopSubscriptions } from "../../src/nostr/zapReceipts";
import { clearNotifications, getNotifications } from "../../src/stores/notificationStore";
import { GAME_D_TAG_PREFIX, GAME_KIND } from "../../src/types/nostr";
import type { GameSummary } from "../../src/nostr/games";

const NOW = Math.floor(Date.now() / 1000);
const game = (opponentPubkey: string, updatedAt = NOW, status = "active") =>
  ({ gameId: opponentPubkey, opponentPubkey, players: [], updatedAt, eventId: "", status }) as GameSummary;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const wide = () => m.subs.filter((s) => s.live && s.relays);

describe("who the bell listens for", () => {
  it("takes active games and recent ones, newest first", () => {
    const games = [game("old", 1, "completed"), game("idle", 1), game("new", 90, "completed"), game(ME)];
    expect(recentOpponents(games, ME, 50)).toEqual(["new", "idle"]);
  });

  it("adds relays only for people it can't hear yet", () => {
    expect(extraRelaysFor([["wss://a", "wss://b", "wss://c"]], ["wss://a/", "wss://c"])).toEqual([]);
    expect(extraRelaysFor([["wss://a", "wss://b", "wss://c"], ["wss://b", "wss://d"]], ["wss://a"])).toEqual([
      "wss://b",
      "wss://d",
    ]);
    expect(extraRelaysFor([], ["wss://a"])).toEqual([]);
  });

  it("never opens more than six", () => {
    const many = Array.from({ length: 12 }, (_, i) => [`wss://${i}a`, `wss://${i}b`]);
    expect(extraRelaysFor(many, [])).toHaveLength(6);
  });
});

describe("listening beyond the default relays", () => {
  beforeEach(() => {
    m.subs = [];
    m.mine = ["wss://mine"];
    m.writes = { [RITA]: ["wss://ritas"] };
    m.games = [];
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {}, length: 0, key: () => null });
  });
  afterEach(() => {
    stopSubscriptions();
    clearNotifications();
    vi.unstubAllGlobals();
  });

  it("hears a reply on the player's own relay, once", async () => {
    startSubscriptions(ME);
    await settle();
    expect(wide().map((s) => [s.filter.kinds, s.relays])).toEqual([
      [[9735], ["wss://mine"]],
      [[1, 1111], ["wss://mine"]],
    ]);
    const reply = {
      id: "e".repeat(64),
      kind: 1,
      pubkey: RITA,
      content: "Good game!",
      created_at: NOW,
      tags: [["p", ME], ["a", `${GAME_KIND}:${ME}:${GAME_D_TAG_PREFIX}g1`]],
    };
    m.subs.filter((s) => (s.filter.kinds as number[])[0] === 1).forEach((s) => s.onEvent(reply));
    expect(getNotifications().map((n) => n.content)).toEqual(["Good game!"]);
  });

  it("adds an opponent's relay when a game with them appears, and drops it on sign-out", async () => {
    startSubscriptions(ME);
    await settle();
    m.games = [game(RITA)];
    m.gamesChanged.forEach((fn) => fn());
    await settle();
    expect(wide().find((s) => s.relays?.includes("wss://ritas"))?.filter).toMatchObject({
      kinds: [1, 1111],
      "#p": [ME],
      authors: [RITA],
    });
    const before = m.subs.length;
    m.gamesChanged.forEach((fn) => fn()); // Same people: nothing to do.
    await settle();
    expect(m.subs).toHaveLength(before);
    stopSubscriptions();
    expect(m.subs.some((s) => s.live)).toBe(false);
    expect(m.gamesChanged).toEqual([]);
  });

  it("picks up the player's relays when they arrive late", async () => {
    m.mine = [];
    startSubscriptions(ME);
    await settle();
    expect(wide()).toEqual([]);
    m.mine = ["wss://mine"];
    m.relaysLoaded!(ME, []);
    await settle();
    expect(wide()).toHaveLength(2);
  });
});
