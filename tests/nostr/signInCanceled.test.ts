import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NDKUser } from "@nostr-dev-kit/ndk";

const ME = "a".repeat(64);
const OTHER = "b".repeat(64);
const extension = {
  getPublicKey: vi.fn<() => Promise<string>>(),
  nip44: { encrypt: vi.fn(async () => "sealed"), decrypt: vi.fn() },
};
vi.stubGlobal("window", { nostr: extension, addEventListener: () => {}, removeEventListener: () => {}, location: { origin: "https://wwz.test" }, localStorage: undefined });

import { RemoteSession } from "../../src/nostr/remoteSigner";
import {
  connectWithBunker,
  connectWithNip07,
  disconnect,
  getCurrentUser,
  initializeNDK,
} from "../../src/nostr/client";
import { encryptOwnSecret } from "../../src/nostr/encryption";

beforeAll(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await initializeNDK({ relays: [], autoConnect: false });
});
afterEach(() => {
  disconnect();
  extension.getPublicKey.mockReset();
  extension.nip44.encrypt.mockClear();
});
afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("signing in with an extension", () => {
  it("doesn't finish after signing out while it was asking", async () => {
    let approve = (_: string) => {};
    extension.getPublicKey.mockReturnValue(new Promise((resolve) => (approve = resolve)));
    const signingIn = connectWithNip07({ restoring: ME });
    disconnect();
    approve(ME);
    await expect(signingIn).rejects.toThrow("canceled");
    expect(getCurrentUser()).toBeNull();
  });

  it("doesn't finish after signing out while the profile loads", async () => {
    extension.getPublicKey.mockResolvedValue(ME);
    let loaded = () => {};
    const profile = vi
      .spyOn(NDKUser.prototype, "fetchProfile")
      .mockReturnValue(new Promise((resolve) => (loaded = () => resolve(null))));
    const signingIn = connectWithNip07();
    await vi.waitFor(() => expect(profile).toHaveBeenCalled());
    disconnect();
    loaded();
    await expect(signingIn).rejects.toThrow("canceled");
    expect(getCurrentUser()).toBeNull();
    profile.mockRestore();
  });
});

describe("signing in with a remote signer", () => {
  it("hands back the pairing to save without waiting for the profile", async () => {
    const profile = vi.spyOn(NDKUser.prototype, "fetchProfile").mockReturnValue(new Promise(() => {}));
    const paired = vi.spyOn(RemoteSession.prototype, "pair").mockResolvedValue(ME);
    const { user } = await connectWithBunker(`bunker://${OTHER}?relay=wss://relay.example&secret=s`);
    expect(user.pubkey).toBe(ME);
    expect(profile).toHaveBeenCalled();
    profile.mockRestore();
    paired.mockRestore();
  }, 3000);
});

describe("encryptOwnSecret", () => {
  it("refuses while the extension is on another account", async () => {
    extension.getPublicKey.mockResolvedValue(OTHER);
    await expect(encryptOwnSecret(ME, "phrase")).rejects.toThrow("different account");
    expect(extension.nip44.encrypt).not.toHaveBeenCalled();
    extension.getPublicKey.mockResolvedValue(ME);
    expect(await encryptOwnSecret(ME, "phrase")).toBe("sealed");
  });
});
