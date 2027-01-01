import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  pay: vi.fn<(invoice: string) => Promise<{ preimage: string }>>(async () => ({ preimage: "" })),
  sign: vi.fn(async () => {}),
  profile: vi.fn(),
  cached: vi.fn(),
}));

vi.mock("../../src/wallet/bitcoinConnect", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/wallet/bitcoinConnect")>()),
  isBitcoinConnectEnabled: () => true,
  payWithBitcoinConnect: mocks.pay,
  refreshBitcoinConnectBalance: async () => null,
}));
vi.mock("../../src/nostr/profiles", () => ({
  fetchProfile: mocks.profile,
  getCachedProfile: mocks.cached,
}));
vi.mock("../../src/nostr/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/nostr/client")>()),
  getCurrentUser: () => ({ pubkey: "a".repeat(64) }),
  getNDK: () => ({}),
  createEvent: () => ({ sign: mocks.sign, rawEvent: () => ({ kind: 9734 }) }),
}));

import { decodeLnurl, sendPayment, zapUser } from "../../src/wallet/walletManager";
import { addWallet, clearAllWallets, setActiveWallet } from "../../src/wallet/walletStore";
import { WalletKind } from "../../src/types/wallet";
import { PaymentUnconfirmedError, showZapError } from "../../src/wallet/paymentOutcome";

/** The recipient's service: its details, then an invoice with this amount. */
function serve(amountPart: string, zaps: boolean) {
  const invoice = `lnbc${amountPart}1qqqq`;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) =>
      new Response(
        JSON.stringify(
          String(url).includes("/.well-known/")
            ? {
                callback: "https://wallet.example/pay",
                ...(zaps ? { allowsNostr: true, nostrPubkey: "b".repeat(64) } : {}),
              }
            : { pr: invoice },
        ),
      ),
    ),
  );
  return invoice;
}
const zap = () =>
  zapUser({ recipientPubkey: "c".repeat(64), amountSats: 21, moveDescription: "gg", gameId: "g" });

beforeEach(() => {
  mocks.pay.mockClear();
  mocks.profile.mockReset().mockResolvedValue({ name: "Nami", lud16: "nami@wallet.example" });
  mocks.cached.mockReset().mockReturnValue(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("paying through Bitcoin Connect when the chosen wallet won't open", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    setActiveWallet(addWallet(WalletKind.SPARK, "Spark Wallet", { hasMnemonic: true }).id);
  });
  afterEach(() => clearAllWallets());

  it("gets an invoice for a Lightning address first", async () => {
    const invoice = serve("210n", false);
    expect((await sendPayment("nami@wallet.example", { amount: 21 })).success).toBe(true);
    expect(mocks.pay).toHaveBeenCalledWith(invoice);
  });

  it("doesn't send it what it can't pay", async () => {
    expect((await sendPayment("sp1pgss9y6fyhznnl22juqntfrg0yaylx4meaefe9c2k9trmp4n5hdvhswfat7rca")).success).toBe(false);
    expect((await sendPayment("nami@wallet.example", { usdbAmount: "5.00" })).success).toBe(false);
    expect(mocks.pay).not.toHaveBeenCalled();
  });
});

describe("decodeLnurl", () => {
  // The example in LUD-01.
  const lnurl =
    "LNURL1DP68GURN8GHJ7UM9WFMXJCM99E3K7MF0V9CXJ0M385EKVCENXC6R2C35XVUKXEFCV5MKVV34X5EKZD3EV56NYD3HXQURZEPEXEJXXEPNXSCRVWFNV9NXZCN9XQ6XYEFHVGCXXCMYXYMNSERXFQ5FNS";
  const url =
    "https://service.com/api?q=3fc3645b439ce8e7f2553a69e5267081d96dcd340693afabe04be7b0ccd178df";

  it("leaves the checksum out of the address", () => {
    expect(decodeLnurl(lnurl)).toBe(url);
    expect(decodeLnurl(`lightning:${lnurl}`)).toBe(url);
  });

  it("refuses anything else", () => {
    expect(() => decodeLnurl("nami@wallet.example")).toThrow();
    expect(() => decodeLnurl("lnurl1qqqqqqqqqqqq")).toThrow();
  });
});

describe.each([
  ["a zap", true],
  ["a plain payment", false],
])("the invoice for %s", (_name, zaps) => {
  it("is paid when it asks for the chosen amount", async () => {
    const invoice = serve("210n", zaps);
    await zap();
    expect(mocks.pay).toHaveBeenCalledWith(invoice);
  });

  it.each([
    ["more", "21u", "Their wallet asked for 2100 sats, not 21."],
    ["less", "10n", "Their wallet asked for 1 sat, not 21."],
    ["part of a sat more", "215n", "Their wallet asked for 21.5 sats, not 21."],
    ["no amount", "", "Their wallet's invoice has no amount."],
  ])("isn't paid when it asks for %s", async (_case, amountPart, message) => {
    serve(amountPart, zaps);
    await expect(zap()).rejects.toThrow(`${message} No sats were sent.`);
    expect(mocks.pay).not.toHaveBeenCalled();
  });
});

describe("sending to a Lightning address", () => {
  it("pays only an invoice for the chosen amount", async () => {
    const invoice = serve("210n", false);
    expect((await sendPayment("nami@wallet.example", { amount: 21 })).success).toBe(true);
    expect(mocks.pay).toHaveBeenCalledWith(invoice);

    mocks.pay.mockClear();
    serve("21u", false);
    expect(await sendPayment("nami@wallet.example", { amount: 21 })).toEqual({
      success: false,
      error: "Their wallet asked for 2100 sats, not 21. No sats were sent.",
    });
    expect(mocks.pay).not.toHaveBeenCalled();
  });
});

describe("trying a failed zap again", () => {
  const params = { recipientPubkey: "c".repeat(64), amountSats: 21, moveDescription: "gg", gameId: "g" };
  /** Zap, and collect what the player is shown. */
  function play() {
    const toasts: { message: string; again?: () => void }[] = [];
    let last: Promise<unknown> = Promise.resolve();
    const send = (invoice?: string): Promise<void> => {
      const sent = zapUser({ ...params, invoice }).then(
        () => void toasts.push({ message: "sent" }),
        (err) => showZapError((message, _tone, action) => void toasts.push({ message, again: action?.onClick }), err, send),
      );
      last = sent;
      return sent;
    };
    return { toasts, send, settled: () => last };
  }

  it("pays the same invoice, without another signature", async () => {
    const invoice = serve("210n", true);
    mocks.sign.mockClear();
    mocks.pay.mockRejectedValueOnce(new Error("Not enough sats"));
    const { toasts, send, settled } = play();
    await send();
    expect(toasts[0].message).toBe("Your wallet couldn't pay: Not enough sats");
    serve("22u", true); // A new invoice would be this one.
    toasts[0].again!();
    await settled();
    expect(mocks.pay.mock.calls).toEqual([[invoice], [invoice]]);
    expect(mocks.sign).toHaveBeenCalledTimes(1);
    expect(toasts.map((t) => t.message).slice(1)).toEqual(["Sending your zap…", "sent"]);
  });

  it("counts as sent when the wallet says the first try was paid", async () => {
    serve("210n", true);
    mocks.pay.mockRejectedValueOnce(new Error("Lost connection"));
    mocks.pay.mockRejectedValueOnce(new Error("Invoice has already been paid"));
    const { toasts, send, settled } = play();
    await send();
    toasts[0].again!();
    await settled();
    expect(toasts[toasts.length - 1].message).toBe("sent");
  });

  it("asks for an invoice when the first try never got one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 500 })));
    const { toasts, send, settled } = play();
    await send();
    expect(mocks.pay).not.toHaveBeenCalled();
    const invoice = serve("210n", true);
    toasts[0].again!();
    await settled();
    expect(mocks.pay.mock.calls).toEqual([[invoice]]);
  });

  it("isn't offered while the zap may still arrive", async () => {
    serve("210n", true);
    mocks.pay.mockRejectedValueOnce(new PaymentUnconfirmedError());
    const { toasts, send } = play();
    await send();
    expect(toasts).toHaveLength(1);
    expect(toasts[0].again).toBeUndefined();
  });
});

describe("a zap that isn't the player's fault", () => {
  /** What the player is shown after a turn that went out. */
  async function shown() {
    const err = await zap().then(
      () => null,
      (e: unknown) => e,
    );
    const toasts: unknown[] = [];
    showZapError((message, tone, action) => void toasts.push([message, tone, action?.label]), err, () => {}, "Turn sent.");
    expect(mocks.pay).not.toHaveBeenCalled();
    return toasts;
  }

  it("says they aren't set up, with nothing to try again", async () => {
    mocks.profile.mockResolvedValue({ name: "nami", displayName: "Nami" });
    expect(await shown()).toEqual([["Turn sent. Nami isn't set up for zaps yet.", "info", undefined]]);
  });

  it.each([
    ["is down", async () => new Response("<html>", { status: 502 })],
    ["refuses", async () => new Response('{"status":"ERROR","reason":"no"}')],
    ["can't be reached", async () => { throw new TypeError("Failed to fetch"); }],
    ["answers without a way to pay", async () => new Response("{}")],
  ])("says their wallet isn't answering when it %s", async (_case, fetch) => {
    vi.stubGlobal("fetch", vi.fn(fetch));
    expect(await shown()).toEqual([
      ["Turn sent. Nami's wallet isn't answering. No sats were sent.", "info", "Try again"],
    ]);
  });

  it("doesn't blame them when the player is offline", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    expect(await shown()).toEqual([
      ["Turn sent. You seem to be offline. No sats were sent.", "info", "Try again"],
    ]);
  });

  it("doesn't call them not set up when their profile didn't load", async () => {
    mocks.profile.mockResolvedValue(null);
    mocks.cached.mockReturnValue({ name: "Nami" });
    expect(await shown()).toEqual([
      ["Turn sent. Couldn't load Nami's profile. No sats were sent.", "info", "Try again"],
    ]);
  });

  it("stays red when the player's own wallet can't pay", async () => {
    serve("210n", true);
    mocks.pay.mockRejectedValueOnce(new Error("Not enough sats"));
    const err = await zap().catch((e: unknown) => e);
    const toast = vi.fn();
    showZapError(toast, err, () => {}, "Turn sent.");
    expect(toast.mock.calls[0].slice(0, 2)).toEqual(["Your wallet couldn't pay: Not enough sats", "info"]);
  });
});
