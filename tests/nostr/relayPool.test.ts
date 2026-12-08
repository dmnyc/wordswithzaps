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
  normalizeRelayUrl,
  pinRelays,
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

function poolHas(url: string): boolean {
  return Array.from(getNDK().pool.relays.values()).some(
    (r) => normalizeRelayUrl(r.url) === normalizeRelayUrl(url),
  );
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
  const partner = new DummyNostrRelay();
  let urls: Record<string, string> = {};

  beforeAll(async () => {
    const [c, u, o, p] = await Promise.all([
      core.start(),
      userRelay.start(),
      opponent.start(),
      partner.start(),
    ]);
    urls = { core: c, user: u, opponent: o, partner: p };
    dummyRelays.splice(0, dummyRelays.length, c);
    await initializeNDK({ relays: [c], autoConnect: true });
    await ensureNDK();
  }, 15000);

  afterAll(async () => {
    disconnect();
    await Promise.all([core.close(), userRelay.close(), opponent.close(), partner.close()]);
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

  it("pinRelays keeps a temporary relay from expiring and release removes it", async () => {
    // Added the way a DM partner subscription adds relays: as a temporary.
    NDKRelaySet.fromRelayUrls([urls.partner], getNDK(), true);
    expect(hasRemovalTimer(urls.partner)).toBe(true);

    const release = pinRelays([urls.partner]);
    expect(hasRemovalTimer(urls.partner)).toBe(false);
    expect(poolHas(urls.partner)).toBe(true);

    // Still counted as temporary: it isn't one of the user's relays.
    await waitFor(() => getConnectedRelayBreakdown().temporary >= 1);

    release();
    expect(poolHas(urls.partner)).toBe(false);
  });

  it("never removes a core relay when a pin on it is released", () => {
    const release = pinRelays([urls.user]);
    release();
    expect(poolHas(urls.user)).toBe(true);
  });

  it("adding a relay to the user's list rescues it from temporary expiry", async () => {
    NDKRelaySet.fromRelayUrls([urls.opponent], getNDK(), true);
    await addRelaysToPool([urls.opponent]);
    expect(hasRemovalTimer(urls.opponent)).toBe(false);
    expect(getCoreRelayUrls()).toContain(normalizeRelayUrl(urls.opponent));
  });
});
