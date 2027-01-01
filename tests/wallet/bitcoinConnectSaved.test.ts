import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ME = "a".repeat(64);
const mocks = vi.hoisted(() => ({
  encrypt: vi.fn(async (_: string, text: string) => `sealed:${btoa(text)}`),
  decrypt: vi.fn(async (_: string, text: string) => atob(text.slice(7))),
}));
vi.mock("@getalby/bitcoin-connect", () => ({
  init: () => {},
  disconnect: () => {},
  connect: () => {},
  getConnectorConfig: () => null,
  onConnecting: () => () => {},
  onConnected: (cb: (provider: object) => void) => {
    cb({});
    return () => {};
  },
  onDisconnected: () => () => {},
}));
vi.mock("../../src/nostr/client", () => ({ getCurrentUser: () => ({ pubkey: ME }) }));
vi.mock("../../src/nostr/encryption", () => ({
  encryptOwnSecret: mocks.encrypt,
  decryptMessage: mocks.decrypt,
  hasNip44Support: () => true,
}));

import { SignerReadError } from "../../src/nostr/signerCheck";
import {
  hasBitcoinConnectConfigForUser,
  restoreBitcoinConnectForUser,
  suspendBitcoinConnectSession,
} from "../../src/wallet/bitcoinConnect";

const connection = JSON.stringify({
  connectorName: "NWC",
  connectorType: "nwc.generic",
  nwcUrl: "nostr+walletconnect://x?secret=topsecret",
});
const saved = new Map<string, string>();
const everything = () => [...saved.values()].join(" ");

beforeEach(() => {
  saved.clear();
  mocks.encrypt.mockClear();
  mocks.decrypt.mockClear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
    removeItem: (k: string) => void saved.delete(k),
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  saved.set("bc:config", connection);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const settled = () => new Promise((r) => setTimeout(r, 10));

describe("a saved Bitcoin Connect wallet", () => {
  it("can't be read after signing out, and comes back on signing in", async () => {
    await restoreBitcoinConnectForUser(ME);
    await settled();
    await suspendBitcoinConnectSession(ME);
    expect(everything()).not.toContain("topsecret");
    expect(hasBitcoinConnectConfigForUser(ME)).toBe(true);

    await restoreBitcoinConnectForUser(ME);
    expect(saved.get("bc:config")).toBe(connection);
    await settled();
    expect(mocks.encrypt).toHaveBeenCalledTimes(1);
  });

  it("isn't kept when the signer won't encrypt it, and isn't asked about again", async () => {
    mocks.encrypt.mockRejectedValueOnce(new Error("User rejected"));
    await restoreBitcoinConnectForUser(ME);
    await settled();
    await restoreBitcoinConnectForUser(ME);
    await settled();
    expect(mocks.encrypt).toHaveBeenCalledTimes(1);
    await suspendBitcoinConnectSession(ME);
    expect(everything()).not.toContain("topsecret");
    expect(hasBitcoinConnectConfigForUser(ME)).toBe(false);
  });

  it("drops a readable copy an older version left", async () => {
    saved.set(`wwz_bc_config_${ME}`, connection);
    await suspendBitcoinConnectSession(ME);
    expect(everything()).not.toContain("topsecret");
  });

  it("stays saved when the signer says no to opening it", async () => {
    await restoreBitcoinConnectForUser(ME);
    await settled();
    await suspendBitcoinConnectSession(ME);
    mocks.decrypt.mockRejectedValueOnce(new Error("User rejected"));
    await expect(restoreBitcoinConnectForUser(ME)).rejects.toThrow(SignerReadError);
    expect(hasBitcoinConnectConfigForUser(ME)).toBe(true);
  });
});
