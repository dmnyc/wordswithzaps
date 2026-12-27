import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** An imported wallet's address from another app, which Breez can't look up. */
const sdk = vi.hoisted(() => ({
  address: undefined as string | undefined,
  fail: false,
}));

vi.mock("@breeztech/breez-sdk-spark/web", () => {
  const instance = {
    addEventListener: async () => "id",
    removeEventListener: async () => {},
    disconnect: async () => {},
    listPayments: async () => ({ payments: [] }),
    getInfo: async () => ({ balanceSats: 0, tokenBalances: new Map() }),
    getUserSettings: async () => ({}),
    getLightningAddress: async () =>
      sdk.address && { lightningAddress: sdk.address },
    registerLightningAddress: async ({ username }: { username: string }) => {
      sdk.address = `${username}@breez.tips`;
      return { lightningAddress: sdk.address };
    },
    syncWallet: async () => {},
  };
  const builder = {
    withDefaultStorage: async () => builder,
    build: async () => {
      if (sdk.fail) throw new Error("offline");
      return instance;
    },
  };
  return {
    default: async () => {},
    defaultConfig: () => ({}),
    SdkBuilder: { new: () => builder },
  };
});
vi.mock("../../src/nostr/client", () => ({
  getCurrentUser: () => ({ pubkey: "me" }),
}));
vi.mock("../../src/nostr/encryption", () => ({
  getEncryptionProvider: () => ({
    encrypt: async (_: string, text: string) => text,
    decrypt: async (_: string, text: string) => text,
  }),
}));

import {
  connectWallet,
  createAndConnectWallet,
  deleteSparkMnemonic,
  disconnectWallet,
  getSparkLightningAddress,
  getSparkState,
  importAndConnectWallet,
  refreshSparkLightningAddress,
  registerLightningAddress,
  setSparkOwnAddress,
} from "../../src/wallet/spark";

const words = `${"abandon ".repeat(11)}about`;
const own = "player@walletofsatoshi.com";

beforeEach(async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  });
  sdk.address = undefined;
  sdk.fail = false;
  await importAndConnectWallet("me", words, "key");
});
afterEach(async () => {
  await disconnectWallet();
  vi.unstubAllGlobals();
});

describe("a Spark wallet's own Lightning address", () => {
  it("is used, and survives a refresh and a reconnect", async () => {
    setSparkOwnAddress(` ${own.toUpperCase()} `);
    expect(getSparkState().lightningAddress).toBe(own);
    expect(await refreshSparkLightningAddress()).toBe(own);

    await disconnectWallet();
    expect(getSparkLightningAddress()).toBeNull();
    await connectWallet("me", "key");
    expect(getSparkLightningAddress()).toBe(own);
  });

  it("refuses text that isn't an address", () => {
    expect(() => setSparkOwnAddress("player")).toThrow("Lightning address");
    expect(getSparkLightningAddress()).toBeNull();
  });

  it("gives way to a newly registered one, or none", async () => {
    setSparkOwnAddress(own);
    setSparkOwnAddress(null);
    expect(getSparkLightningAddress()).toBeNull();

    setSparkOwnAddress(own);
    await registerLightningAddress("player");
    expect(getSparkLightningAddress()).toBe("player@breez.tips");
  });

  it("doesn't carry over to another wallet", async () => {
    setSparkOwnAddress(own);
    await disconnectWallet();
    await importAndConnectWallet("me", words, "key");
    expect(getSparkLightningAddress()).toBeNull();

    setSparkOwnAddress(own);
    await disconnectWallet();
    await createAndConnectWallet("me", "key");
    expect(getSparkLightningAddress()).toBeNull();

    setSparkOwnAddress(own);
    deleteSparkMnemonic("me");
    expect(getSparkLightningAddress()).toBeNull();
  });

  it("comes back with the old wallet when an import fails", async () => {
    setSparkOwnAddress(own);
    await disconnectWallet();
    sdk.fail = true;
    await expect(importAndConnectWallet("me", words, "key")).rejects.toThrow();
    sdk.fail = false;
    await connectWallet("me", "key");
    expect(getSparkLightningAddress()).toBe(own);
  });
});
