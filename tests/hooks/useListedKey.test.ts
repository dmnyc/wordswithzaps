import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listsPubkey, loadListedKeys } from "../../src/hooks/useListedKey";
import { ANNOUNCER_PUBKEY } from "../../src/settings/earlyAccess";

const KEY = "ab".repeat(32);

describe("listsPubkey", () => {
  it("finds a key under any name", () => {
    expect(listsPubkey({ names: { a: "c".repeat(64), b: KEY.toUpperCase() } }, KEY)).toBe(true);
    expect(listsPubkey({ names: { a: "c".repeat(64) } }, KEY)).toBe(false);
  });

  it("says no to anything unreadable", () => {
    for (const file of [null, undefined, "", {}, { names: null }, { names: { a: 1 } }]) {
      expect(listsPubkey(file, KEY)).toBe(false);
    }
  });

  it("the site's own file holds hex keys, not npubs", () => {
    const file = JSON.parse(readFileSync("public/.well-known/nostr.json", "utf8"));
    const keys = Object.values(file.names);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(keys).toContain(ANNOUNCER_PUBKEY);
  });
});

describe("loadListedKeys", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("asks again after a failure, then once per page load", async () => {
    const file = { names: { a: KEY } };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValue({ ok: true, json: async () => file });
    vi.stubGlobal("fetch", fetch);
    await expect(loadListedKeys()).rejects.toThrow("500");
    await expect(loadListedKeys()).resolves.toEqual(file);
    await expect(loadListedKeys()).resolves.toEqual(file);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
