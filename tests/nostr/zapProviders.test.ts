import { beforeEach, describe, expect, it, vi } from "vitest";
import { person, zapReceipt, zapRequest } from "../helpers/zaps";

const { fetchLnurl, fetchProfile } = vi.hoisted(() => {
  const map = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
    },
  });
  return { fetchLnurl: vi.fn(), fetchProfile: vi.fn() };
});
vi.mock("../../src/wallet/lnurlFetch", () => ({ fetchLnurl }));
vi.mock("../../src/nostr/profiles", () => ({ fetchProfile }));

const SENDER = person(1);
const SERVICE = person(3);
const STRANGER = person(4);
const ME = person(2).pubkey;

let isGenuineReceipt: typeof import("../../src/nostr/zapProviders").isGenuineReceipt;
beforeEach(async () => {
  localStorage.clear();
  vi.resetModules(); // forget earlier lookups
  ({ isGenuineReceipt } = await import("../../src/nostr/zapProviders"));
  fetchProfile.mockReset().mockResolvedValue({ lud16: "me@wallet.example" });
  fetchLnurl.mockReset().mockResolvedValue({ nostrPubkey: SERVICE.pubkey });
});

describe("isGenuineReceipt", () => {
  const request = zapRequest(SENDER, ME);

  it("takes a receipt from the recipient's wallet service, asking it once", async () => {
    expect(await isGenuineReceipt(zapReceipt(SERVICE, ME, request))).toBe(true);
    expect(await isGenuineReceipt(zapReceipt(SERVICE, ME, zapRequest(SENDER, ME, { content: "2" })))).toBe(true);
    expect(fetchLnurl).toHaveBeenCalledTimes(1);
    expect(fetchLnurl.mock.calls[0][0]).toBe("https://wallet.example/.well-known/lnurlp/me");
  });

  it("refuses one that anyone else signed", async () => {
    expect(await isGenuineReceipt(zapReceipt(STRANGER, ME, request))).toBe(false);
  });

  it("refuses a sender who didn't sign, another recipient, and a changed receipt", async () => {
    const unsigned = JSON.stringify({ kind: 9734, pubkey: SENDER.pubkey, content: "", tags: [["p", ME]] });
    const altered = JSON.stringify({ ...JSON.parse(request), content: "altered" });
    const object = JSON.stringify({ ...JSON.parse(request), content: { crash: true } });
    for (const bad of [unsigned, altered, object, "null", "{", "[]"]) {
      expect(await isGenuineReceipt(zapReceipt(SERVICE, ME, bad))).toBe(false);
    }
    expect(await isGenuineReceipt(zapReceipt(SERVICE, ME, zapRequest(SENDER, STRANGER.pubkey)))).toBe(false);
    const real = zapReceipt(STRANGER, ME, request);
    expect(await isGenuineReceipt({ ...real, pubkey: SERVICE.pubkey })).toBe(false);
  });

  it("keeps zaps from the service someone used before", async () => {
    await isGenuineReceipt(zapReceipt(SERVICE, ME, request));
    vi.resetModules();
    ({ isGenuineReceipt } = await import("../../src/nostr/zapProviders"));
    fetchLnurl.mockResolvedValue({ nostrPubkey: person(9).pubkey });
    expect(await isGenuineReceipt(zapReceipt(person(9), ME, request))).toBe(true);
    expect(await isGenuineReceipt(zapReceipt(SERVICE, ME, request))).toBe(true);
  });

  it("gives the benefit of the doubt only when the service was never reached", async () => {
    fetchLnurl.mockRejectedValue(new Error("down"));
    expect(await isGenuineReceipt(zapReceipt(SERVICE, ME, request))).toBe(true);
    localStorage.setItem("wwz_zap_providers", JSON.stringify({ [ME]: [SERVICE.pubkey] }));
    expect(await isGenuineReceipt(zapReceipt(STRANGER, ME, request))).toBe(false);
  });
});
