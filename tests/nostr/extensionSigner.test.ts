import { beforeEach, describe, expect, it, vi } from "vitest";
import { ExtensionSigner } from "../../src/nostr/extensionSigner";

const ME = "a".repeat(64);
const getPublicKey = vi.fn();
beforeEach(() => {
  getPublicKey.mockReset();
  Object.assign(globalThis, { window: { nostr: { getPublicKey } } });
});

describe("ExtensionSigner", () => {
  it("asks once while it's answered", async () => {
    getPublicKey.mockResolvedValue(ME);
    const signer = new ExtensionSigner();
    await Promise.all([signer.user(), signer.user()]);
    expect((await signer.user()).pubkey).toBe(ME);
    expect(getPublicKey).toHaveBeenCalledTimes(1);
  });

  it("asks again after it was declined, and says when it's answered", async () => {
    const late = vi.fn();
    const signer = new ExtensionSigner(() => ME, late);
    getPublicKey.mockRejectedValueOnce(new Error("declined")).mockResolvedValue(ME);
    await expect(signer.user()).rejects.toThrow("declined");
    expect(signer.declined).toBe(true);
    expect((await signer.user()).pubkey).toBe(ME);
    expect(signer.declined).toBe(false);
    expect(late.mock.calls).toEqual([[ME]]);
  });

  it("won't let another account sign for the one on screen", async () => {
    const signer = new ExtensionSigner(() => ME);
    getPublicKey.mockRejectedValueOnce(new Error("declined")).mockResolvedValue("b".repeat(64));
    await expect(signer.user()).rejects.toThrow();
    await expect(signer.user()).rejects.toThrow("different account");
  });
});
