import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import {
  SimplePool,
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  nip44,
  type Event as NostrEvent,
} from "nostr-tools";
import { bytesToHex } from "@noble/hashes/utils";
import { DummyNostrRelay } from "../helpers/dummyRelay";

const { dummyRelays } = vi.hoisted(() => {
  /**
   * Browsers dispatch the events triggered by WebSocket.close() asynchronously.
   * Node's built-in (undici) WebSocket dispatches `error` synchronously from
   * close() on a failed connection, and nostr-tools >=2.26 calls ws.close()
   * inside its own onerror handler, so Node alone recurses until the stack
   * overflows. Mirror browser semantics so the "unreachable relay" test runs
   * the same code path as production. nostr-tools captures the WebSocket class
   * at module load, so this has to run before the imports below.
   */
  const NodeWebSocket = globalThis.WebSocket;
  class BrowserLikeWebSocket extends NodeWebSocket {
    close(code?: number, reason?: string): void {
      setTimeout(() => super.close(code, reason), 0);
    }
  }
  globalThis.WebSocket = BrowserLikeWebSocket;
  return { dummyRelays: [] as string[] };
});

vi.mock("../../src/types/nostr", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/types/nostr")>();
  return {
    ...actual,
    DEFAULT_RELAYS: dummyRelays,
    METADATA_RELAYS: dummyRelays,
  };
});

import {
  connectNwcWallet,
  disconnectNwcWallet,
  getActiveNwcUri,
  getNwcBalance,
  getNwcState,
  isNwcConnected,
  NwcConnectAbortedError,
} from "../../src/wallet/nwc";

/** Minimal NIP-47 (nip44_v2) wallet service answering get_info / get_balance. */
function startWalletService(relayUrl: string, balanceSats: number) {
  const serviceSk = generateSecretKey();
  const servicePubkey = getPublicKey(serviceSk);
  const pool = new SimplePool();

  const info = finalizeEvent(
    {
      kind: 13194,
      created_at: Math.floor(Date.now() / 1000),
      tags: [["encryption", "nip44_v2"]],
      content: "get_info get_balance",
    },
    serviceSk,
  );

  const sub = pool.subscribeMany(
    [relayUrl],
    { kinds: [23194], "#p": [servicePubkey] },
    {
      onevent: (req: NostrEvent) => {
        const convKey = nip44.v2.utils.getConversationKey(serviceSk, req.pubkey);
        let method: string;
        try {
          // NIP-44-only service: NIP-04 requests fail to decrypt and are ignored.
          ({ method } = JSON.parse(nip44.v2.decrypt(req.content, convKey)) as {
            method: string;
          });
        } catch {
          return;
        }
        const result =
          method === "get_info"
            ? { alias: `svc-${balanceSats}`, methods: ["get_info", "get_balance"] }
            : { balance: balanceSats * 1000 };
        const resp = finalizeEvent(
          {
            kind: 23195,
            created_at: Math.floor(Date.now() / 1000),
            tags: [
              ["p", req.pubkey],
              ["e", req.id],
              ["encryption", "nip44_v2"],
            ],
            content: nip44.v2.encrypt(
              JSON.stringify({ result_type: method, result }),
              convKey,
            ),
          },
          serviceSk,
        );
        void Promise.allSettled(pool.publish([relayUrl], resp));
      },
    },
  );

  const uri = () =>
    `nostr+walletconnect://${servicePubkey}?relay=${encodeURIComponent(relayUrl)}&secret=${bytesToHex(generateSecretKey())}`;

  return {
    info,
    uri,
    close: () => {
      sub.close();
      pool.close([relayUrl]);
    },
  };
}

describe("NWC connect verifies the new session before replacing the active one", () => {
  const relay = new DummyNostrRelay();
  let serviceA: ReturnType<typeof startWalletService>;
  let serviceB: ReturnType<typeof startWalletService>;

  beforeAll(async () => {
    const url = await relay.start();
    dummyRelays.splice(0, dummyRelays.length, url);
    serviceA = startWalletService(url, 1000);
    serviceB = startWalletService(url, 2000);
    relay.events.push(serviceA.info, serviceB.info);
  }, 15000);

  afterAll(async () => {
    disconnectNwcWallet();
    serviceA.close();
    serviceB.close();
    await relay.close();
  });

  it("keeps the working wallet when a new connection string fails", async () => {
    const goodUri = serviceA.uri();
    await connectNwcWallet(goodUri);
    expect(isNwcConnected()).toBe(true);
    expect(getNwcState().balance).toBe(1000);

    // Unreachable relay => the new session can't be verified.
    const badUri = `nostr+walletconnect://${getPublicKey(generateSecretKey())}?relay=${encodeURIComponent("ws://127.0.0.1:9")}&secret=${bytesToHex(generateSecretKey())}`;
    await expect(connectNwcWallet(badUri)).rejects.toThrow();

    expect(isNwcConnected()).toBe(true);
    expect(getActiveNwcUri()).toBe(goodUri);
    expect(getNwcState().connected).toBe(true);
    // The original session must still be live and usable.
    expect(await getNwcBalance()).toBe(1000);
  }, 60000);

  it("discards a verified session when shouldCommit returns false (e.g. background restore)", async () => {
    const userUri = serviceA.uri();
    await connectNwcWallet(userUri);

    await expect(
      connectNwcWallet(serviceB.uri(), { shouldCommit: () => false }),
    ).rejects.toBeInstanceOf(NwcConnectAbortedError);

    expect(getActiveNwcUri()).toBe(userUri);
    expect(await getNwcBalance()).toBe(1000);
  }, 30000);

  it("a connect that is superseded by a newer connect never overwrites it", async () => {
    const slowFirst = connectNwcWallet(serviceA.uri()).then(
      () => null,
      (e: unknown) => e,
    );
    const newerUri = serviceB.uri();
    const newer = connectNwcWallet(newerUri);

    await expect(newer).resolves.toBeTruthy();
    expect(await slowFirst).toBeInstanceOf(NwcConnectAbortedError);
    expect(getActiveNwcUri()).toBe(newerUri);
    expect(getNwcState().balance).toBe(2000);
  }, 30000);

  it("connects to a NIP-44-only wallet whose info event never arrives (probes NIP-44 before NIP-04)", async () => {
    // No kind:13194 info event published for this service.
    const silentInfo = startWalletService(relay.url, 3000);
    try {
      const uri = silentInfo.uri();
      const state = await connectNwcWallet(uri);
      expect(state.connected).toBe(true);
      expect(state.encryption).toBe("nip44_v2");
      expect(state.balance).toBe(3000);
      expect(getActiveNwcUri()).toBe(uri);
    } finally {
      silentInfo.close();
    }
  }, 30000);

  it("disconnect cancels an in-flight connect", async () => {
    const pending = connectNwcWallet(serviceA.uri());
    disconnectNwcWallet();
    await expect(pending).rejects.toBeInstanceOf(NwcConnectAbortedError);
    expect(isNwcConnected()).toBe(false);
    expect(getNwcState().connected).toBe(false);
  }, 30000);
});
