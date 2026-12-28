import { describe, expect, it, vi } from "vitest";
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  type EventTemplate,
} from "nostr-tools/pure";
import { assertExtensionHolds, NoExtensionError } from "../../src/nostr/extensionCheck";

const sk = generateSecretKey();
const pubkey = getPublicKey(sk);
const ext = (key = sk) => ({
  getPublicKey: vi.fn(async () => getPublicKey(key)),
  signEvent: vi.fn(async (e: EventTemplate) => finalizeEvent({ ...e }, key) as unknown),
  nip44: {} as unknown,
});

describe("assertExtensionHolds", () => {
  it("accepts an extension that signs for the account", async () => {
    await expect(assertExtensionHolds(pubkey, ext())).resolves.toBeUndefined();
  });

  it("says when there's no extension", async () => {
    vi.stubGlobal("window", {});
    await expect(assertExtensionHolds(pubkey)).rejects.toBeInstanceOf(NoExtensionError);
    vi.unstubAllGlobals();
  });

  it("refuses another account without asking for a signature", async () => {
    const other = ext(generateSecretKey());
    await expect(assertExtensionHolds(pubkey, other)).rejects.toThrow("different account");
    expect(other.signEvent).not.toHaveBeenCalled();
  });

  it("refuses an extension that can't open encrypted games", async () => {
    await expect(
      assertExtensionHolds(pubkey, { ...ext(), nip44: undefined }),
    ).rejects.toThrow("can't open your games");
  });

  it("refuses one that only knows the public key", async () => {
    const other = generateSecretKey();
    const e = {
      ...ext(),
      signEvent: async (t: EventTemplate) => ({ ...finalizeEvent({ ...t }, other), pubkey }),
    };
    await expect(assertExtensionHolds(pubkey, e)).rejects.toThrow("can't sign");
    await expect(
      assertExtensionHolds(pubkey, { ...ext(), signEvent: async () => null }),
    ).rejects.toThrow("can't sign");
  });

  it("changes nothing when the player declines", async () => {
    const e = { ...ext(), signEvent: async () => Promise.reject(new Error("no")) };
    await expect(assertExtensionHolds(pubkey, e)).rejects.toThrow("didn't approve");
  });
});
