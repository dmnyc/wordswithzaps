import { beforeEach, describe, expect, it } from "vitest";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  };
});

describe("thread seen count", () => {
  it("starts at zero, catches up when read, and never goes back", async () => {
    const { getThreadSeenCount, markThreadSeen, subscribeThreadSeen } = await import(
      "../../src/nostr/share"
    );
    let calls = 0;
    const off = subscribeThreadSeen(() => calls++);
    expect(getThreadSeenCount("g1")).toBe(0);
    markThreadSeen("g1", 4);
    expect(getThreadSeenCount("g1")).toBe(4);
    markThreadSeen("g1", 2);
    expect(getThreadSeenCount("g1")).toBe(4);
    expect(store.get("wwz_game_thread_seen_g1")).toBe("4");
    expect(calls).toBe(1);
    off();
    expect(getThreadSeenCount("other")).toBe(0);
  });
});
