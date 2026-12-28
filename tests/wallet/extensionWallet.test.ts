import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let user: { pubkey: string } | null = { pubkey: "a".repeat(64) };
let anonymous = false;
vi.mock("../../src/nostr/client", () => ({ getCurrentUser: () => user }));
vi.mock("../../src/stores/anonymousStore", () => ({ isAnonymousPubkey: () => anonymous }));

const provider = (over: Record<string, unknown> = {}) => ({
  isSidecar: true,
  enable: vi.fn(async () => ({ enabled: true })),
  getBalance: vi.fn(async () => ({ balance: 1234 })),
  sendPayment: vi.fn(async () => ({ preimage: "beef" })),
  ...over,
});

let store: Record<string, string>;
async function load(webln?: unknown) {
  vi.resetModules();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { webln }));
  return import("../../src/wallet/extensionWallet");
}

beforeEach(() => {
  user = { pubkey: "a".repeat(64) };
  anonymous = false;
  store = {};
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => void (store[k] = v),
    removeItem: (k: string) => void delete store[k],
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("finding the extension's wallet", () => {
  it("finds Sidecar and Coaster when they have a wallet", async () => {
    let m = await load(provider());
    await m.checkExtensionWallet();
    expect(m.getExtensionWallet()).toBe("Sidecar");
    m = await load(provider({ isSidecar: undefined, isCoaster: true }));
    await m.checkExtensionWallet();
    expect(m.getExtensionWallet()).toBe("Coaster");
  });

  it("says no when the extension has no wallet", async () => {
    const m = await load(provider({ enable: async () => Promise.reject(new Error("No wallet connected in Sidecar")) }));
    await m.checkExtensionWallet();
    expect(m.getExtensionWallet()).toBeNull();
  });

  it("never prompts another wallet extension", async () => {
    const other = provider({ isSidecar: undefined });
    const m = await load(other);
    await m.checkExtensionWallet();
    expect(m.getExtensionWallet()).toBeNull();
    expect(other.enable).not.toHaveBeenCalled();
  });

  it("isn't offered to anonymous players", async () => {
    const m = await load(provider());
    await m.checkExtensionWallet();
    anonymous = true;
    expect(m.getExtensionWallet()).toBeNull();
  });

  it("notices one that arrives late", async () => {
    const m = await load();
    m.startExtensionWallet();
    expect(m.getExtensionWallet()).toBeNull();
    (window as unknown as { webln: unknown }).webln = provider();
    window.dispatchEvent(new Event("webln:ready"));
    await vi.waitFor(() => expect(m.getExtensionWallet()).toBe("Sidecar"));
  });
});

describe("the balance", () => {
  it("is read once unprompted, then after payments", async () => {
    const p = provider();
    const m = await load(p);
    await m.checkExtensionWallet();
    await m.readExtensionBalance("again");
    expect(p.getBalance).not.toHaveBeenCalled();
    await m.readExtensionBalance("first");
    await m.readExtensionBalance("first");
    expect(p.getBalance).toHaveBeenCalledTimes(1);
    expect(m.getExtensionBalance()).toBe(1234);
    await m.readExtensionBalance("again");
    expect(p.getBalance).toHaveBeenCalledTimes(2);
  });

  it("remembers a no until the player asks", async () => {
    const no = provider({ getBalance: vi.fn(async () => Promise.reject(new Error("You rejected this request"))) });
    let m = await load(no);
    await m.checkExtensionWallet();
    await m.readExtensionBalance("first");
    const p = provider();
    m = await load(p); // the next visit
    await m.checkExtensionWallet();
    await m.readExtensionBalance("first");
    expect(p.getBalance).not.toHaveBeenCalled();
    await m.readExtensionBalance("player");
    expect(m.getExtensionBalance()).toBe(1234);
  });

  it("isn't shown to the next account", async () => {
    const m = await load(provider());
    await m.checkExtensionWallet();
    await m.readExtensionBalance("first");
    user = { pubkey: "b".repeat(64) };
    expect(m.getExtensionBalance()).toBeNull();
  });
});

describe("paying", () => {
  const failing = async (message: string) => {
    const m = await load(provider({ sendPayment: async () => Promise.reject(new Error(message)) }));
    return m.payWithExtension("lnbc1").catch((e: Error) => e);
  };

  it("hands over the invoice", async () => {
    const p = provider();
    const m = await load(p);
    await expect(m.payWithExtension("lnbc1")).resolves.toEqual({ preimage: "beef" });
    expect(p.sendPayment).toHaveBeenCalledWith("lnbc1");
  });

  // Word for word from the two extensions.
  it.each([
    "Sidecar did not respond in time. The payment may have gone through: check your wallet before trying again.",
    "Coaster did not respond in time. The payment may still have gone through. Check your wallet before trying again.",
    "Coaster lost the connection while handling this. Check whether it went through before retrying.",
    "The message port closed before a response was received.",
    "Your wallet didn't respond in time — it may be offline or not running.",
    "Lost the connection to your wallet — please try again.",
    "Could not read wallet response",
    "Payment status unknown",
  ])("doesn't call it failed: %s", async (message) => {
    expect((await failing(message))?.toString()).toContain("hasn't confirmed this yet");
  });

  it.each([
    "You rejected this payment",
    "The request timed out waiting for approval in Sidecar",
    "This invoice has expired.",
    "Insufficient balance.",
    "The payment failed",
    "Coaster didn't respond. Make sure it's enabled, then try again.",
  ])("passes on a clear no: %s", async (message) => {
    expect((await failing(message))?.toString()).toContain(message);
  });
});
