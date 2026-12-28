import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  pay: vi.fn<(invoice: string) => Promise<{ preimage: string }>>(async () => ({ preimage: "" })),
  sign: vi.fn(async () => {}),
}));

vi.mock("../../src/wallet/bitcoinConnect", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/wallet/bitcoinConnect")>()),
  isBitcoinConnectEnabled: () => true,
  payWithBitcoinConnect: mocks.pay,
  refreshBitcoinConnectBalance: async () => null,
}));
vi.mock("../../src/nostr/profiles", () => ({
  fetchProfile: async () => ({ lud16: "nami@wallet.example" }),
}));
vi.mock("../../src/nostr/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/nostr/client")>()),
  getCurrentUser: () => ({ pubkey: "a".repeat(64) }),
  getNDK: () => ({}),
  createEvent: () => ({ sign: mocks.sign, rawEvent: () => ({ kind: 9734 }) }),
}));

import { sendPayment, zapUser } from "../../src/wallet/walletManager";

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
});
afterEach(() => {
  vi.unstubAllGlobals();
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
