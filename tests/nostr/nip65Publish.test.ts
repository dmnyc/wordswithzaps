import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import { NDKPrivateKeySigner } from "@nostr-dev-kit/ndk";
import { verifyEvent, type VerifiedEvent } from "nostr-tools/pure";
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
  STARTER_LARGE,
  STARTER_MAX,
  STARTER_MIN,
  STARTER_PICK,
  STARTER_REACH,
  STARTER_RELAYS,
  buildNip65Tags,
  isValidRelayUrl,
  starterPoolOrderedFor,
  starterRelayList,
  starterRelaysFor,
  validateNip65Entries,
} from "../../src/nostr/relayPolicy";
import {
  checkNip65RelayListStatus,
  clearRelayCache,
  connectWithPrivateKey,
  disconnect,
  ensureNDK,
  generateKeypair,
  initializeNDK,
  publishNewAccountProfile,
  publishNip65RelayList,
} from "../../src/nostr/client";
import { RELAY_LIST_KIND } from "../../src/types/nostr";

describe("Sidecar-modeled NIP-65 starter relay policy", () => {
  it("picks 3 deterministic relays in pool order, always including starter[0] and 1 reach relay, never pre-picking large relays", () => {
    const reachTier = new Set<string>(
      STARTER_RELAYS.slice(1, 1 + STARTER_REACH),
    );
    const largeSet = new Set<string>(STARTER_LARGE);
    const distinctSets = new Set<string>();

    for (let i = 0; i < 100; i++) {
      const hex = i.toString(16).padStart(64, "a");
      const picked = starterRelaysFor(hex);

      expect(picked).toHaveLength(STARTER_PICK);
      expect(new Set(picked).size).toBe(STARTER_PICK);
      expect(picked[0]).toBe(STARTER_RELAYS[0]);
      expect(picked.some((u) => reachTier.has(u))).toBe(true);
      expect(picked.some((u) => largeSet.has(u))).toBe(false);

      // Verify pool order is preserved
      const indices = picked.map((u) =>
        STARTER_RELAYS.indexOf(u as (typeof STARTER_RELAYS)[number]),
      );
      expect(indices).toEqual([...indices].sort((a, b) => a - b));

      // Verify determinism (including case insensitivity)
      expect(starterRelaysFor(hex.toUpperCase())).toEqual(picked);

      distinctSets.add(picked.join(","));
    }

    // Should spread across multiple combinations across 100 accounts
    expect(distinctSets.size).toBeGreaterThan(3);
  });

  it("starterRelayList returns read+write entries matching starterRelaysFor", () => {
    const pubkey = "1".repeat(64);
    const urls = starterRelaysFor(pubkey);
    expect(starterRelayList(pubkey)).toEqual(
      urls.map((url) => ({ url, read: true, write: true })),
    );
  });

  it("starterPoolOrderedFor places the account's 3 picked relays first followed by remaining pool in order", () => {
    const pubkey = "c".repeat(64);
    const picked = starterRelaysFor(pubkey);
    const ordered = starterPoolOrderedFor(pubkey);

    expect(ordered).toHaveLength(STARTER_RELAYS.length);
    expect(new Set(ordered).size).toBe(STARTER_RELAYS.length);
    expect(ordered.slice(0, picked.length)).toEqual(picked);
  });

  it("buildNip65Tags formats read/write/both markers, normalizes, deduplicates, and filters invalid entries", () => {
    const tags = buildNip65Tags([
      { url: "  WSS://Relay.One.Example/// ", read: true, write: true },
      { url: "wss://inbox.example/", read: true, write: false },
      { url: "wss://outbox.example", read: false, write: true },
      { url: "wss://split.example/", read: true, write: false },
      { url: "WSS://SPLIT.EXAMPLE", read: false, write: true }, // merges to read+write
      { url: "https://not-a-relay.example", read: true, write: true },
      { url: "wss://", read: true, write: true },
      { url: "wss://disabled.example", read: false, write: false },
    ]);

    expect(tags).toEqual([
      ["r", "wss://relay.one.example"],
      ["r", "wss://inbox.example", "read"],
      ["r", "wss://outbox.example", "write"],
      ["r", "wss://split.example"],
    ]);
  });

  it("validates relay URLs and enforces min/max/read/write constraints", () => {
    expect(isValidRelayUrl("wss://relay.btcforplebs.com")).toBe(true);
    expect(isValidRelayUrl("ws://127.0.0.1:8080")).toBe(true);
    expect(isValidRelayUrl("https://relay.example")).toBe(false);
    expect(isValidRelayUrl("wss://")).toBe(false);

    expect(
      validateNip65Entries(
        [{ url: "wss://one.example", read: true, write: true }],
        { min: STARTER_MIN, max: STARTER_MAX },
      ),
    ).toBe("Keep at least two relays.");

    expect(
      validateNip65Entries(
        [
          { url: "wss://one.example", read: true, write: true },
          { url: "wss://two.example", read: true, write: true },
          { url: "wss://three.example", read: true, write: true },
          { url: "wss://four.example", read: true, write: true },
          { url: "wss://five.example", read: true, write: true },
        ],
        { min: STARTER_MIN, max: STARTER_MAX },
      ),
    ).toBe("Choose at most 4 relays.");

    expect(
      validateNip65Entries(
        [
          { url: "wss://one.example", read: true, write: false },
          { url: "wss://two.example", read: true, write: false },
        ],
        { min: STARTER_MIN, max: STARTER_MAX },
      ),
    ).toBe("At least one write relay is required.");

    expect(
      validateNip65Entries(
        [
          { url: "wss://one.example", read: false, write: true },
          { url: "wss://two.example", read: false, write: true },
        ],
        { min: STARTER_MIN, max: STARTER_MAX },
      ),
    ).toBe("At least one read relay is required.");

    expect(
      validateNip65Entries(
        [
          { url: "wss://one.example", read: true, write: true },
          { url: "wss://two.example", read: true, write: true },
        ],
        { min: STARTER_MIN, max: STARTER_MAX },
      ),
    ).toBeNull();
  });
});

describe("NIP-65 status check & publishing against dummy relay", () => {
  const relay = new DummyNostrRelay();
  // "No list" takes two relays' word.
  const second = new DummyNostrRelay();
  let relayUrl = "";

  beforeAll(async () => {
    const urls = await Promise.all([relay.start(), second.start()]);
    relayUrl = urls[0];
    dummyRelays.splice(0, dummyRelays.length, ...urls);
    await initializeNDK({ relays: urls, autoConnect: true });
    await ensureNDK();
  }, 15000);

  afterAll(async () => {
    disconnect();
    await Promise.all([relay.close(), second.close()]);
  });

  beforeEach(() => {
    relay.clear();
    clearRelayCache();
  });

  it("detects 'none' when relay answers EOSE with no kind:10002, publishes kind:10002, and refuses silent overwrite", async () => {
    const account = generateKeypair();
    await connectWithPrivateKey(account.secretKeyHex);

    // 1. Fresh account on live relay => status: "none"
    const initial = await checkNip65RelayListStatus(account.pubkey, {
      force: true,
    });
    expect(initial.status).toBe("none");
    expect(initial.respondedRelays).toBeGreaterThanOrEqual(1);
    expect(initial.relays.all).toEqual([]);

    // 2. Publish starter relays (modeled as read+write)
    const published = await publishNip65RelayList(
      [
        { url: relayUrl, read: true, write: true },
        { url: `${relayUrl}/`, read: true, write: true }, // duplicate normalized away
      ],
      { pubkey: account.pubkey, minRelays: 1, maxRelays: STARTER_MAX },
    );

    expect(published.relays.all).toEqual([relayUrl]);
    expect(published.publishedTo).toContain(relayUrl);

    // Verify stored event on dummy relay is a valid signed kind:10002
    const kind10002Events = relay.events.filter(
      (e) => e.kind === RELAY_LIST_KIND && e.pubkey === account.pubkey,
    );
    expect(kind10002Events).toHaveLength(1);
    expect(verifyEvent(kind10002Events[0] as unknown as VerifiedEvent)).toBe(
      true,
    );
    expect(kind10002Events[0].tags).toEqual([["r", relayUrl]]);
    expect(kind10002Events[0].content).toBe("");

    // 3. Re-checking with force: true returns "published"
    clearRelayCache();
    const after = await checkNip65RelayListStatus(account.pubkey, {
      force: true,
    });
    expect(after.status).toBe("published");
    expect(after.relays.read).toEqual([relayUrl]);
    expect(after.relays.write).toEqual([relayUrl]);

    // 4. Attempting starter publish again without allowOverwrite refuses to clobber
    await expect(
      publishNip65RelayList([{ url: relayUrl, read: true, write: true }], {
        pubkey: account.pubkey,
      }),
    ).rejects.toThrow(/already published/i);
  }, 15000);

  it("supports pre-login new-account NIP-65 + profile publish using an explicit signer", async () => {
    disconnect();
    const fresh = generateKeypair();
    const signer = new NDKPrivateKeySigner(fresh.secretKeyHex);

    const res = await publishNip65RelayList(
      [{ url: relayUrl, read: true, write: true }],
      {
        skipExistenceCheck: true,
        signer,
        pubkey: fresh.pubkey,
        minRelays: 1,
        maxRelays: STARTER_MAX,
      },
    );
    expect(res.relays.all).toEqual([relayUrl]);

    await publishNewAccountProfile("Alice Starter", {
      signer,
      additionalRelays: [relayUrl],
    });

    const kind10002 = relay.events.find(
      (e) => e.kind === RELAY_LIST_KIND && e.pubkey === fresh.pubkey,
    );
    const kind0 = relay.events.find(
      (e) => e.kind === 0 && e.pubkey === fresh.pubkey,
    );

    expect(kind10002).toBeDefined();
    expect(verifyEvent(kind10002 as unknown as VerifiedEvent)).toBe(true);
    expect(kind0).toBeDefined();
    expect(verifyEvent(kind0 as unknown as VerifiedEvent)).toBe(true);
    expect(JSON.parse(kind0!.content)).toEqual({
      display_name: "Alice Starter",
      name: "Alice Starter",
    });
  }, 15000);

  it("fails closed as 'unreachable' and refuses to publish when relays do not respond", async () => {
    const offlineAccount = generateKeypair();
    await connectWithPrivateKey(offlineAccount.secretKeyHex);

    // Shut down every relay in the pool so none can answer
    await Promise.all([relay.close(), second.close()]);
    // Wait briefly for the WebSocket close event to propagate to NDK's pool
    await new Promise((resolve) => setTimeout(resolve, 150));

    const status = await checkNip65RelayListStatus(offlineAccount.pubkey, {
      force: true,
      timeoutMs: 800,
    });
    expect(status.status).toBe("unreachable");
    expect(status.respondedRelays).toBe(0);

    await expect(
      publishNip65RelayList([{ url: relayUrl, read: true, write: true }], {
        pubkey: offlineAccount.pubkey,
      }),
    ).rejects.toThrow(/did not respond/i);
  }, 15000);
});
