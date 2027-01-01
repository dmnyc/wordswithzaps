import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Opening a Spark wallet takes a while. What happens meanwhile must not leave the wrong one open. */
interface FakeSdk {
  phrase: string;
  closed: boolean;
}
const sdk = vi.hoisted(() => ({
  building: [] as { phrase: string; finish: () => void }[],
  all: [] as { phrase: string; closed: boolean }[],
  lnurl: { commentAllowed: 0, bolt11: "lnbc210n1qqqq" },
  prepared: [] as { comment?: string }[],
  paid: 0,
  meanwhile: async () => {},
}));

vi.mock("@breeztech/breez-sdk-spark/web", () => {
  const make = (phrase: string) => {
    const mine: FakeSdk = { phrase, closed: false };
    sdk.all.push(mine);
    return {
      addEventListener: async () => "id",
      removeEventListener: async () => {},
      disconnect: async () => void (mine.closed = true),
      listPayments: async () => ({ payments: [] }),
      getInfo: async () => ({ balanceSats: 5, tokenBalances: new Map() }),
      getUserSettings: async () => ({}),
      getLightningAddress: async () => undefined,
      syncWallet: async () => {},
      parse: async () => ({
        type: "lightningAddress",
        address: "nami@wallet.example",
        payRequest: {
          minSendable: 1000,
          maxSendable: 1e9,
          commentAllowed: sdk.lnurl.commentAllowed,
        },
      }),
      prepareLnurlPay: async (request: { comment?: string }) => {
        sdk.prepared.push(request);
        await sdk.meanwhile();
        return { invoiceDetails: { invoice: { bolt11: sdk.lnurl.bolt11 } } };
      },
      lnurlPay: async () => {
        sdk.paid++;
        return { payment: { id: "p", status: "completed", paymentType: "send", amount: 21n, fees: 0n, timestamp: 1 } };
      },
    };
  };
  return {
    default: async () => {},
    defaultConfig: () => ({}),
    SdkBuilder: {
      new: (_: unknown, seed: { mnemonic: string }) => {
        const builder = {
          withDefaultStorage: async () => builder,
          build: () =>
            new Promise((resolve) =>
              sdk.building.push({
                phrase: seed.mnemonic,
                finish: () => resolve(make(seed.mnemonic)),
              }),
            ),
        };
        return builder;
      },
    },
  };
});
vi.mock("../../src/nostr/client", () => ({
  getCurrentUser: () => ({ pubkey: "me" }),
  getNDK: () => ({}),
}));

import {
  disconnectWallet,
  getOpenSparkWalletId,
  initializeSdk,
  isSparkInitialized,
  sendSparkPayment,
} from "../../src/wallet/spark";
import { getSparkWalletId } from "../../src/wallet/spark/phrase";

const A = `${"abandon ".repeat(11)}about`;
const B = `${"zoo ".repeat(11)}wrong`;
const building = (n: number) => vi.waitFor(() => expect(sdk.building).toHaveLength(n));
const openNow = () => sdk.all.filter((s) => !s.closed).map((s) => s.phrase);

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
    removeItem: (k: string) => void saved.delete(k),
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.assign(sdk, { building: [], all: [], prepared: [], paid: 0, meanwhile: async () => {} });
  sdk.lnurl = { commentAllowed: 0, bolt11: "lnbc210n1qqqq" };
});
afterEach(async () => {
  await disconnectWallet();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("opening a Spark wallet", () => {
  it("is called off by signing out", async () => {
    const opening = initializeSdk("a", A, "key");
    const failed = expect(opening).rejects.toThrow();
    await building(1);
    await disconnectWallet();
    sdk.building[0].finish();
    await failed;
    await vi.waitFor(() => expect(openNow()).toEqual([]));
    expect(isSparkInitialized()).toBe(false);
  });

  it("gives way to the next account's wallet, whichever is ready first", async () => {
    const first = expect(initializeSdk("a", A, "key")).rejects.toThrow();
    await building(1);
    await disconnectWallet();
    const second = initializeSdk("b", B, "key");
    await building(2);
    sdk.building[1].finish();
    await second;
    sdk.building[0].finish();
    await first;
    await vi.waitFor(() => expect(openNow()).toEqual([B]));
    expect(getOpenSparkWalletId()).toBe(getSparkWalletId(B));
    expect(isSparkInitialized()).toBe(true);
  });

  it("happens once when two screens ask for the same one", async () => {
    const both = Promise.all([initializeSdk("a", A, "key"), initializeSdk("a", A, "key")]);
    await building(1);
    sdk.building[0].finish();
    expect(await both).toEqual([true, true]);
    expect(sdk.building).toHaveLength(1);
  });
});

describe("paying a Lightning address from Spark", () => {
  beforeEach(async () => {
    const opening = initializeSdk("a", A, "key");
    await building(1);
    sdk.building[0].finish();
    await opening;
  });

  it("only sends as much of a comment as their service takes", async () => {
    await sendSparkPayment("nami@wallet.example", 21, "good game").catch(() => {});
    sdk.lnurl.commentAllowed = 4;
    await sendSparkPayment("nami@wallet.example", 21, "good game").catch(() => {});
    expect(sdk.prepared.map((p) => p.comment)).toEqual([undefined, "good"]);
  });

  it("sends nothing when the wallet closes while it's being prepared", async () => {
    sdk.meanwhile = () => disconnectWallet();
    await expect(sendSparkPayment("nami@wallet.example", 21)).rejects.toThrow("No sats were sent");
    expect(sdk.paid).toBe(0);
  });

  it("refuses an invoice for another amount", async () => {
    sdk.lnurl.bolt11 = "lnbc21u1qqqq";
    await expect(sendSparkPayment("nami@wallet.example", 21)).rejects.toThrow("No sats were sent");
    expect(sdk.paid).toBe(0);
  });
});
