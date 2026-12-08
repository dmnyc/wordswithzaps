import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { generateSecretKey, getPublicKey } from "nostr-tools";
import { bytesToHex } from "@noble/hashes/utils";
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
  backupNwcToNostr,
  checkOwnNwcBackupStatus,
  listNwcBackups,
} from "../../src/wallet/nwc";
import {
  connectWithPrivateKey,
  disconnect,
  ensureNDK,
  initializeNDK,
} from "../../src/nostr/client";

/**
 * Regression: a single relay that never answers (auth-gated DM relay, dead
 * connection) used to make the whole backup lookup hang until a 15s timeout
 * that then threw away the backups the healthy relays had returned.
 */
describe("wallet backup lookup with a hung relay", () => {
  const healthy = new DummyNostrRelay();
  const hung = new DummyNostrRelay();
  const userSk = generateSecretKey();
  const userPubkey = getPublicKey(userSk);

  beforeAll(async () => {
    const urls = await Promise.all([healthy.start(), hung.start()]);
    hung.reqDelayMs = 60_000; // accepts events, never answers REQs in time
    dummyRelays.splice(0, dummyRelays.length, ...urls);
    await initializeNDK({ relays: urls, autoConnect: true });
    await ensureNDK();
    await connectWithPrivateKey(bytesToHex(userSk));
  }, 15000);

  afterAll(async () => {
    disconnect();
    await Promise.all([healthy.close(), hung.close()]);
  });

  it("returns backups from healthy relays instead of timing out", async () => {
    const walletSk = generateSecretKey();
    const uri = `nostr+walletconnect://${getPublicKey(walletSk)}?relay=${encodeURIComponent("wss://relay.wallet.example")}&secret=${bytesToHex(generateSecretKey())}`;
    await backupNwcToNostr(userPubkey, uri);

    const started = Date.now();
    const backups = await listNwcBackups(userPubkey);
    const elapsed = Date.now() - started;

    expect(backups).toHaveLength(1);
    expect(backups[0].uri).toBe(uri);
    expect(backups[0].isOwnBackup).toBe(true);
    // Old behavior: rejected after 15s and returned nothing.
    expect(elapsed).toBeLessThan(9_000);

    const status = await checkOwnNwcBackupStatus(userPubkey);
    expect(status.exists).toBe(true);
  }, 45000);
});
