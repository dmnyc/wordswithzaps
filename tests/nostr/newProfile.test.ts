import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  publishAvatar: vi.fn(),
  publishNewAccountProfile: vi.fn(),
  updateProfile: vi.fn(),
  fetchProfileMetadata: vi.fn(),
}));
const ME = "a".repeat(64);
vi.mock("../../src/avatar/avatar", () => ({ publishAvatar: mocks.publishAvatar }));
vi.mock("../../src/nostr/client", () => ({
  getCurrentUser: () => ({ pubkey: "a".repeat(64) }),
  getNDK: () => ({ signer: {} }),
  publishNewAccountProfile: mocks.publishNewAccountProfile,
}));
vi.mock("../../src/nostr/profileEdit", () => ({ updateProfile: mocks.updateProfile }));
vi.mock("../../src/nostr/profiles", () => ({
  cacheProfile: vi.fn(),
  fetchProfileMetadata: mocks.fetchProfileMetadata,
}));

import { getNewProfile, publishNewProfile } from "../../src/nostr/newProfile";

const first = { name: "Lisa", avatar: { kind: "tile" as const, style: "gold" as const }, relays: ["wss://r.test"] };
const URL = "https://blossom.test/a.png";

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.publishAvatar.mockReset().mockResolvedValue(URL);
  mocks.publishNewAccountProfile.mockReset().mockResolvedValue(undefined);
  mocks.updateProfile.mockReset().mockResolvedValue(undefined);
  mocks.fetchProfileMetadata.mockReset().mockResolvedValue(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a new account's profile", () => {
  it("goes out once, with its picture", async () => {
    expect(await publishNewProfile(ME, { first })).toBe("done");
    expect(mocks.publishNewAccountProfile).toHaveBeenCalledWith(
      "Lisa",
      expect.objectContaining({ fields: { picture: URL }, additionalRelays: first.relays }),
    );
    expect(getNewProfile(ME)).toBeNull();
    expect(await publishNewProfile(ME)).toBe("done");
    expect(mocks.publishNewAccountProfile).toHaveBeenCalledTimes(1);
  });

  it("is kept and tried again when no relay takes it", async () => {
    mocks.publishNewAccountProfile.mockRejectedValueOnce(new Error("offline"));
    expect(await publishNewProfile(ME, { first })).toBe("unpublished");
    expect(getNewProfile(ME)).toMatchObject({ name: "Lisa" });
    expect(await publishNewProfile(ME)).toBe("done");
    expect(getNewProfile(ME)).toBeNull();
  });

  it("publishes the name without waiting for a picture, then adds it", async () => {
    mocks.publishAvatar.mockRejectedValueOnce(new Error("too slow"));
    expect(await publishNewProfile(ME, { first })).toBe("no-picture");
    expect(mocks.publishNewAccountProfile).toHaveBeenCalledWith("Lisa", expect.objectContaining({ fields: {} }));
    mocks.fetchProfileMetadata.mockResolvedValue({ name: "Lisa" });
    expect(await publishNewProfile(ME)).toBe("done");
    expect(mocks.updateProfile).toHaveBeenCalledWith({ picture: URL });
  });

  it("never replaces a profile saved some other way since", async () => {
    mocks.publishNewAccountProfile.mockRejectedValueOnce(new Error("offline"));
    await publishNewProfile(ME, { first });
    mocks.fetchProfileMetadata.mockResolvedValue({ name: "Lisa S" });
    expect(await publishNewProfile(ME)).toBe("done");
    expect(mocks.publishNewAccountProfile).toHaveBeenCalledTimes(1);
    expect(getNewProfile(ME)).toBeNull();
  });
});
