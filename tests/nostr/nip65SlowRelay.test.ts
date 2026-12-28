import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { DummyNostrRelay } from "../helpers/dummyRelay";

const { dummyRelays, directories } = vi.hoisted(() => ({
  dummyRelays: [] as string[],
  directories: [] as string[],
}));

vi.mock("../../src/types/nostr", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/types/nostr")>();
  return {
    ...actual,
    DEFAULT_RELAYS: dummyRelays,
    METADATA_RELAYS: directories,
  };
});

import {
  checkNip65RelayListStatus,
  clearRelayCache,
  connectWithPrivateKey,
  disconnect,
  ensureNDK,
  initializeNDK,
  publishNip65RelayList,
} from "../../src/nostr/client";
import { RELAY_LIST_KIND } from "../../src/types/nostr";

/**
 * Regression: NDK's grouped EOSE fires once >=2 relays / >=50% have answered.
 * An account whose kind:10002 lives only on a slower relay (e.g. an indexer)
 * must NOT be reported as "none", or onboarding would overwrite its list.
 */
describe("NIP-65 status check waits for every connected relay", () => {
  const fastA = new DummyNostrRelay();
  const fastB = new DummyNostrRelay();
  const slow = new DummyNostrRelay();

  beforeAll(async () => {
    const urls = await Promise.all([fastA.start(), fastB.start(), slow.start()]);
    slow.reqDelayMs = 1500;
    dummyRelays.splice(0, dummyRelays.length, ...urls);
    directories.splice(0, directories.length, urls[2]);
    await initializeNDK({ relays: urls, autoConnect: true });
    await ensureNDK();
  }, 15000);

  afterAll(async () => {
    disconnect();
    await Promise.all([fastA.close(), fastB.close(), slow.close()]);
  });

  it("reports 'published' when only a slow relay holds the relay list, and refuses to overwrite it", async () => {
    clearRelayCache();
    const secret = generateSecretKey();
    const pubkey = getPublicKey(secret);
    const existingList = finalizeEvent(
      {
        kind: RELAY_LIST_KIND,
        created_at: Math.floor(Date.now() / 1000) - 60,
        tags: [["r", "wss://my-own-relay.example/Inbox"]],
        content: "",
      },
      secret,
    );
    slow.events.push(existingList);

    const result = await checkNip65RelayListStatus(pubkey, {
      force: true,
      timeoutMs: 5000,
    });
    expect(result.status).toBe("published");
    expect(result.relays.all).toEqual(["wss://my-own-relay.example/Inbox"]);

    // Publishing a starter list must be refused without explicit overwrite approval.
    clearRelayCache();
    await connectWithPrivateKey(
      Array.from(secret, (b) => b.toString(16).padStart(2, "0")).join(""),
    );
    await expect(
      publishNip65RelayList(
        [
          { url: dummyRelays[0], read: true, write: true },
          { url: dummyRelays[1], read: true, write: true },
        ],
        { pubkey },
      ),
    ).rejects.toThrow(/already published/);

    const lists = [fastA, fastB, slow].flatMap((r) =>
      r.events.filter((e) => e.kind === RELAY_LIST_KIND && e.pubkey === pubkey),
    );
    expect(lists).toHaveLength(1);
    expect(lists[0].id).toBe(existingList.id);
  }, 20000);

  it("reports 'unreachable' (not 'none') when a connected relay never answers in time", async () => {
    clearRelayCache();
    const pubkey = getPublicKey(generateSecretKey());
    const result = await checkNip65RelayListStatus(pubkey, {
      force: true,
      timeoutMs: 800, // slow relay answers after 1500ms
    });
    expect(result.status).toBe("unreachable");
  }, 10000);

  it("reports 'none' only after every relay answered with no relay list", async () => {
    clearRelayCache();
    const pubkey = getPublicKey(generateSecretKey());
    const result = await checkNip65RelayListStatus(pubkey, {
      force: true,
      timeoutMs: 5000,
    });
    expect(result.status).toBe("none");
  }, 10000);

  it("doesn't take the big relays' word that there's no list when no directory answered", async () => {
    clearRelayCache();
    const pubkey = getPublicKey(generateSecretKey());
    directories.splice(0, directories.length, "ws://127.0.0.1:9");
    const result = await checkNip65RelayListStatus(pubkey, { force: true, timeoutMs: 5000 });
    directories.splice(0, directories.length, dummyRelays[2]);
    expect(result.status).toBe("unreachable");
  }, 10000);
});

describe("relay URL normalization preserves case-sensitive paths", () => {
  it("lowercases only scheme + host and strips trailing slashes", async () => {
    const { normalizeStarterRelayUrl, buildNip65Tags } = await import(
      "../../src/nostr/relayPolicy"
    );
    expect(normalizeStarterRelayUrl("  WSS://Relay.Example.COM/Inbox?token=AbC/ ")).toBe(
      "wss://relay.example.com/Inbox?token=AbC",
    );
    expect(normalizeStarterRelayUrl("wss://Relay.Example.com/")).toBe(
      "wss://relay.example.com",
    );
    expect(
      buildNip65Tags([
        { url: "wss://relay.example.com/Inbox?token=AbC", read: true, write: true },
      ]),
    ).toEqual([["r", "wss://relay.example.com/Inbox?token=AbC"]]);
  });
});
