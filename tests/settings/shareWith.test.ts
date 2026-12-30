import { afterEach, beforeEach, expect, it, vi } from "vitest";

const updateSetting = vi.hoisted(() => {
  const store = new Map<string, string>();
  Object.assign(globalThis, {
    window: {},
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    },
  });
  return vi.fn();
});
vi.mock("../../src/settings/nostrSettings", () => ({ onSettingsReplaced: () => {}, updateSetting }));

import { getShareWith, setShareWith } from "../../src/settings/appSettings";

beforeEach(() => {
  localStorage.clear();
  updateSetting.mockClear();
});
afterEach(() => vi.restoreAllMocks());

it("remembers the choice for each player", () => {
  expect(getShareWith("me", "ann")).toBe(true);
  setShareWith("me", "ann", true);
  setShareWith("me", "bob", false);
  expect(getShareWith("me", "ann")).toBe(true);
  expect(getShareWith("me", "bob")).toBe(false);
  setShareWith("me", "bob", true);
  expect(getShareWith("me", "bob")).toBe(true);
});

it("starts new players private once anyone is, and sharing with one doesn't undo it", () => {
  setShareWith("me", "bob", false);
  setShareWith("me", "ann", true);
  expect(getShareWith("me", "cat")).toBe(false);
});

it("keeps each account's choices apart, and never syncs who they're about", () => {
  setShareWith("me", "bob", false);
  setShareWith("me", "ann", true);
  setShareWith("other", "bob", true);
  expect(getShareWith("me", "bob")).toBe(false);
  expect(getShareWith("other", "bob")).toBe(true);
  expect(updateSetting.mock.calls).toEqual([["shareToNostrDefault", false]]);
});

it("reads damaged storage as no choice", () => {
  localStorage.setItem("wwz_share_with_me", "{oops");
  expect(getShareWith("me", "ann")).toBe(true);
});
