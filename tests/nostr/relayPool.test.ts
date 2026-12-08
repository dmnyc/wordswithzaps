import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NDKRelaySet } from "@nostr-dev-kit/ndk";
import { DummyNostrRelay } from "../helpers/dummyRelay";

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
  addRelaysToPool,
  disconnect,
  ensureNDK,
  getConnectedRelayBreakdown,
  getCoreRelayUrls,
  getNDK,
  initializeNDK,
  limitRelayUrls,
  normalizeRelayUrl,
} from "../../src/nostr/client";

type PoolInternals = {
  temporaryRelayTimers: Map<string, ReturnType<typeof setTimeout>>;
};

async function waitFor(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}

function hasRemovalTimer(url: string): boolean {
  const timers = (getNDK().pool as unknown as PoolInternals).temporaryRelayTimers;
  return Array.from(timers.keys()).some(
    (k) => normalizeRelayUrl(k) === normalizeRelayUrl(url),
  );
}

describe("relay pool: core vs temporary relays", () => {
  const core = new DummyNostrRelay();
  const userRelay = new DummyNostrRelay();
  const opponent = new DummyNostrRelay();
  let urls: Record<string, string> = {};

  beforeAll(async () => {
    const [c, u, o] = await Promise.all([
      core.start(),
      userRelay.start(),
      opponent.start(),
    ]);
    urls = { core: c, user: u, opponent: o };
    dummyRelays.splice(0, dummyRelays.length, c);
    await initializeNDK({ relays: [c], autoConnect: true });
    await ensureNDK();
  }, 15000);

  afterAll(async () => {
    disconnect();
    await Promise.all([core.close(), userRelay.close(), opponent.close()]);
  });

  it("does not let NDK add the user's or the extension's relays on its own", () => {
    expect(getNDK().autoConnectUserRelays).toBe(false);
  });

  it("counts the user's relays as core and ad-hoc relay sets as temporary", async () => {
    await addRelaysToPool([urls.user]);
    NDKRelaySet.fromRelayUrls([urls.opponent], getNDK(), true);

    await waitFor(() => {
      const b = getConnectedRelayBreakdown();
      return b.core === 2 && b.temporary === 1;
    });
    expect(getCoreRelayUrls()).toEqual(
      [urls.core, urls.user].map(normalizeRelayUrl).sort(),
    );
    // The opponent relay is temporary: NDK has scheduled its removal.
    expect(hasRemovalTimer(urls.opponent)).toBe(true);
  });

  it("limitRelayUrls keeps pool and core relays but caps new temporary ones", () => {
    const extras = Array.from({ length: 20 }, (_, i) => `wss://extra-${i}.example.com`);
    const limited = limitRelayUrls([urls.core, urls.user, ...extras]);
    expect(limited).toContain(normalizeRelayUrl(urls.core));
    expect(limited).toContain(normalizeRelayUrl(urls.user));
    // At most 8 relays that aren't already in the pool or the user's own.
    expect(limited.filter((u) => u.includes("extra-")).length).toBe(8);
  });

  it("adding a relay to the user's list rescues it from temporary expiry", async () => {
    NDKRelaySet.fromRelayUrls([urls.opponent], getNDK(), true);
    await addRelaysToPool([urls.opponent]);
    expect(hasRemovalTimer(urls.opponent)).toBe(false);
    expect(getCoreRelayUrls()).toContain(normalizeRelayUrl(urls.opponent));
  });
});
