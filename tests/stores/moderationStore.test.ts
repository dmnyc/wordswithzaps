import { beforeEach, describe, expect, it, vi } from "vitest";

const relay = vi.hoisted(() => ({
  lists: {} as Record<number, { id: string; tags: string[][]; content: string; createdAt?: number } | null>,
  decrypt: vi.fn<(pubkey: string, content: string) => Promise<string[][]>>(),
}));
vi.mock("../../src/nostr/moderation", () => ({
  fetchLatestList: async (_pubkey: string, kind: number) =>
    relay.lists[kind] ? { createdAt: 0, ...relay.lists[kind] } : null,
  decryptOwnList: (pubkey: string, content: string) => relay.decrypt(pubkey, content),
}));

import { applyFollowList, getModeration, heldListEntries, loadModeration } from "../../src/stores/moderationStore";

const ME = "a".repeat(64);
const FRIEND = "b".repeat(64);

describe("moderation store", () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
      clear: () => data.clear(),
    });
    relay.lists = {};
    relay.decrypt.mockReset();
  });

  it("merges public and private mutes and reads follows", async () => {
    relay.lists[10000] = { id: "m1", tags: [["p", "pub"]], content: "secret" };
    relay.lists[3] = { id: "f1", tags: [["p", FRIEND], ["p", "not-hex"]], content: "" };
    relay.decrypt.mockResolvedValue([["word", "spam"]]);
    await loadModeration(ME);
    const { mute, follows } = getModeration();
    expect(mute.pubkeys.has("pub")).toBe(true);
    expect(mute.words).toEqual(["spam"]);
    expect([...follows!]).toEqual([FRIEND]);
  });

  it("decrypts each list version once", async () => {
    relay.lists[10000] = { id: "m1", tags: [], content: "secret" };
    relay.decrypt.mockResolvedValue([["p", "hidden"]]);
    await loadModeration(ME);
    await loadModeration(ME);
    expect(relay.decrypt).toHaveBeenCalledTimes(1);
    expect(getModeration().mute.pubkeys.has("hidden")).toBe(true);
  });

  it("retries a failed decryption on the next load", async () => {
    relay.lists[10000] = { id: "m1", tags: [], content: "secret" };
    relay.decrypt.mockRejectedValueOnce(new Error("user said no"));
    await loadModeration(ME);
    relay.decrypt.mockResolvedValueOnce([["p", "hidden"]]);
    await loadModeration(ME);
    expect(relay.decrypt).toHaveBeenCalledTimes(2);
    expect(getModeration().mute.pubkeys.has("hidden")).toBe(true);
  });

  it("keeps the cached lists when no relay answers", async () => {
    relay.lists[10000] = { id: "m1", tags: [["p", "pub"]], content: "" };
    await loadModeration(ME);
    relay.lists = {};
    await loadModeration(ME);
    expect(getModeration().mute.pubkeys.has("pub")).toBe(true);
  });

  it("ignores a relay that still has the list from before your last change", async () => {
    const NEW = "c".repeat(64);
    applyFollowList(ME, [["p", FRIEND], ["p", NEW]], 200);
    relay.lists[3] = { id: "old", tags: [["p", FRIEND]], content: "", createdAt: 100 };
    await loadModeration(ME);
    expect([...getModeration().follows!]).toEqual([FRIEND, NEW]);
    relay.lists[3] = { id: "newer", tags: [["p", NEW]], content: "", createdAt: 300 };
    await loadModeration(ME);
    expect([...getModeration().follows!]).toEqual([NEW]);
    expect(heldListEntries(ME).followsAt).toBe(300);
  });
});
