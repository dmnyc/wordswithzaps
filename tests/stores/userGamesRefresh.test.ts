import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  onEvent: null as ((e: { id: string }) => void) | null,
  finish: [] as (() => void)[],
  fetches: 0,
}));
vi.mock("../../src/nostr/client", () => ({
  normalizeRelayUrl: (u: string) => u,
  onUserRelaysLoaded: () => () => {},
  subscribeToEvents: (_f: unknown, onEvent: (e: { id: string }) => void) => {
    m.onEvent = onEvent;
    return { unsubscribe: () => {} };
  },
}));
vi.mock("../../src/nostr/games", () => ({
  loadCachedGames: () => [],
  saveCachedGames: () => {},
  fetchUserGames: () => {
    m.fetches++;
    return new Promise((resolve) => m.finish.push(() => resolve([])));
  },
}));
import { startUserGamesSync, stopUserGamesSync } from "../../src/stores/userGamesStore";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  stopUserGamesSync();
  vi.useRealTimers();
});

it("looks again after a move that arrives during a refresh, once per move", async () => {
  startUserGamesSync("me");
  expect(m.fetches).toBe(1);
  m.onEvent!({ id: "a" });
  m.onEvent!({ id: "a" });
  m.finish.shift()!();
  await vi.advanceTimersByTimeAsync(1000);
  expect(m.fetches).toBe(2);
  m.onEvent!({ id: "a" });
  m.finish.shift()!();
  await vi.advanceTimersByTimeAsync(1000);
  expect(m.fetches).toBe(2);
});
