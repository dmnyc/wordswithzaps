import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Nothing but the player removing a wallet may drop or replace its phrase. */
const sdk = vi.hoisted(() => ({ fail: false, built: [] as string[] }));
const signer = vi.hoisted(() => ({
  encrypt: async (text: string) => text,
  decrypt: async (text: string) => text,
}));

vi.mock("@breeztech/breez-sdk-spark/web", () => {
  const instance = {
    addEventListener: async () => "id",
    removeEventListener: async () => {},
    disconnect: async () => {},
    listPayments: async () => ({ payments: [] }),
    getInfo: async () => ({ balanceSats: 0, tokenBalances: new Map() }),
    getUserSettings: async () => ({}),
    getLightningAddress: async () => undefined,
    syncWallet: async () => {},
  };
  return {
    default: async () => {},
    defaultConfig: () => ({}),
    SdkBuilder: {
      new: (_: unknown, seed: { mnemonic: string }) => {
        const builder = {
          withDefaultStorage: async () => builder,
          build: async () => {
            if (sdk.fail) throw new Error("offline");
            sdk.built.push(seed.mnemonic);
            return instance;
          },
        };
        return builder;
      },
    },
  };
});
vi.mock("../../src/nostr/client", () => ({
  getCurrentUser: () => ({ pubkey: "me" }),
  getNDK: () => ({}),
  fetchOwnEvents: async () => [],
}));
vi.mock("../../src/nostr/encryption", () => ({
  encryptOwnSecret: (_: string, text: string) => signer.encrypt(text),
  getEncryptionProvider: () => ({
    encrypt: (_: string, text: string) => signer.encrypt(text),
    decrypt: (_: string, text: string) => signer.decrypt(text),
  }),
  hasNip44Support: () => true,
  encryptMessage: async (_: string, text: string) => text,
  decryptMessage: async (_: string, text: string) => text,
}));

import { SignerReadError } from "../../src/nostr/signerCheck";
import {
  connectWallet,
  createAndConnectWallet,
  deleteSparkMnemonic,
  disconnectWallet,
  getOpenSparkWalletId,
  importAndConnectWallet,
} from "../../src/wallet/spark";
import { backupSparkToNostr, deleteSparkBackupFromNostr } from "../../src/wallet/spark/backup";
import { getSparkWalletId } from "../../src/wallet/spark/phrase";
import {
  getBackupConfirmed,
  getStoredMnemonic,
  saveMnemonicCiphertext,
  setBackupConfirmed,
} from "../../src/wallet/spark/storage";

const mine = `${"abandon ".repeat(11)}about`;
const other = `${"zoo ".repeat(11)}wrong`;

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  });
  sdk.fail = false;
  sdk.built = [];
  signer.encrypt = async (text) => text;
  signer.decrypt = async (text) => text;
});
afterEach(async () => {
  await disconnectWallet();
  vi.unstubAllGlobals();
});

describe("a saved Spark phrase", () => {
  it("isn't replaced by a new or imported wallet", async () => {
    saveMnemonicCiphertext("me", mine);
    const before = getStoredMnemonic("me");
    await expect(createAndConnectWallet("me", "key")).rejects.toThrow("already saved");
    await expect(importAndConnectWallet("me", other, "key")).rejects.toThrow("already saved");
    await expect(importAndConnectWallet("me", other, "key", "cipher")).rejects.toThrow("already saved");
    expect(getStoredMnemonic("me")).toBe(before);
    expect(sdk.built).toEqual([]);
  });

  it("wins when it arrives while the signer is encrypting another", async () => {
    signer.encrypt = async (text) => {
      saveMnemonicCiphertext("me", mine);
      return text;
    };
    await expect(createAndConnectWallet("me", "key")).rejects.toThrow("already saved");
    expect(getStoredMnemonic("me")).toContain(mine);
    expect(sdk.built).toEqual([]);
  });

  it("survives a signer that answers with something else", async () => {
    saveMnemonicCiphertext("me", mine);
    for (const reply of ["", "error: denied", "null", mine.replace("about", "4bout")]) {
      signer.decrypt = async () => reply;
      await expect(connectWallet("me", "key")).rejects.toThrow(SignerReadError);
    }
    signer.decrypt = async (text) => text;
    expect(await connectWallet("me", "key")).toBe(true);
    expect(sdk.built).toEqual([mine]);
    expect(getOpenSparkWalletId()).toBe(getSparkWalletId(mine));
  });

  it("isn't backed up, or its backup deleted, from an odd reply", async () => {
    saveMnemonicCiphertext("me", mine);
    signer.decrypt = async () => "error: denied";
    await expect(backupSparkToNostr("me")).rejects.toThrow(SignerReadError);
    await expect(deleteSparkBackupFromNostr("me")).rejects.toThrow(SignerReadError);
  });

  it("stays when an online backup doesn't open, and goes when a typed one doesn't", async () => {
    sdk.fail = true;
    await expect(importAndConnectWallet("me", mine, "key")).rejects.toThrow();
    expect(getStoredMnemonic("me")).toBeNull();
    await expect(importAndConnectWallet("me", mine, "key", mine)).rejects.toThrow();
    expect(getStoredMnemonic("me")).toContain(mine);
  });
});

describe("whether a Spark wallet is backed up", () => {
  it("starts over with each wallet", async () => {
    await importAndConnectWallet("me", mine, "key");
    setBackupConfirmed("me", true);
    await disconnectWallet();
    deleteSparkMnemonic("me");
    expect(getBackupConfirmed("me")).toBeNull();

    await createAndConnectWallet("me", "key");
    expect(getBackupConfirmed("me")).toBe(false);
  });
});
