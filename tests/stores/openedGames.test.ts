import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getOpenedGames, isNewGame, markGameOpened } from "../../src/stores/openedGamesStore";

const ME = "a".repeat(64);
const THEM = "b".repeat(64);
const game = { gameId: "g1", status: "active" as const, turnIndex: 1, playerTwo: ME };
const none = new Set<string>();

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  });
});
afterEach(() => void vi.unstubAllGlobals());

it("points out a game someone else started until it's opened", () => {
  expect(isNewGame(game, ME, getOpenedGames(ME))).toBe(true);
  markGameOpened(ME, "g1");
  expect(isNewGame(game, ME, getOpenedGames(ME))).toBe(false);
  // Another account in this browser hasn't seen it.
  expect(getOpenedGames(THEM).has("g1")).toBe(false);
  expect(getOpenedGames(ME)).toBe(getOpenedGames(ME));
});

it("leaves out your own, finished and already played games", () => {
  expect(isNewGame({ ...game, playerTwo: THEM }, ME, none)).toBe(false);
  expect(isNewGame({ ...game, status: "abandoned" as never }, ME, none)).toBe(false);
  // You've played in it, here or in another browser.
  expect(isNewGame({ ...game, turnIndex: 2 }, ME, none)).toBe(false);
  // Not read yet.
  expect(isNewGame({ ...game, turnIndex: undefined }, ME, none)).toBe(false);
});
