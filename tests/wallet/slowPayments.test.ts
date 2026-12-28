import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Wallets that answer late, or not at all. */
type Pay = { id: string; status: string; method: string; paymentType: string; details?: object };
const INVOICE = "lnbc210n1abc";
const payment = (status: string, method = "lightning"): Pay => ({
  id: "p1",
  status,
  method,
  paymentType: "send",
  details:
    method === "lightning"
      ? { type: "lightning", invoice: INVOICE, htlcDetails: { preimage: "ff" } }
      : { type: "withdraw", txId: "tx" },
});
const sdk = vi.hoisted(() => ({
  send: (async () => ({})) as () => Promise<object>,
  latest: null as object | null,
  history: [] as object[],
  sends: 0,
}));

vi.mock("@breeztech/breez-sdk-spark/web", () => {
  const instance = {
    addEventListener: async () => "id",
    removeEventListener: async () => {},
    disconnect: async () => {},
    getInfo: async () => ({ balanceSats: 5000, tokenBalances: new Map() }),
    getUserSettings: async () => ({}),
    getLightningAddress: async () => undefined,
    syncWallet: async () => {},
    parse: async () => ({ type: "bolt11Invoice", amountMsat: 21000 }),
    prepareSendPayment: async () => ({}),
    sendPayment: () => {
      sdk.sends++;
      return sdk.send();
    },
    getPayment: async () => ({ payment: sdk.latest }),
    listPayments: async () => ({ payments: sdk.history }),
  };
  const builder = { withDefaultStorage: async () => builder, build: async () => instance };
  return {
    default: async () => {},
    defaultConfig: () => ({}),
    SdkBuilder: { new: () => builder },
  };
});

const bc = vi.hoisted(() => ({
  send: (async () => ({ preimage: "" })) as () => Promise<{ preimage: string }>,
  transactions: [] as object[],
}));
vi.mock("@getalby/bitcoin-connect", () => ({
  requestProvider: async () => ({
    sendPayment: () => bc.send(),
    listTransactions: async () => ({ transactions: bc.transactions }),
    getBalance: async () => ({ balance: 1 }),
  }),
  init: () => {},
  onConnected: () => () => {},
  onDisconnected: () => () => {},
}));

import { disconnectWallet, initializeSdk, sendSparkPayment } from "../../src/wallet/spark";
import * as bitcoinConnect from "../../src/wallet/bitcoinConnect";
import { PAYMENT_FAILED, PaymentUnconfirmedError } from "../../src/wallet/paymentOutcome";

const words =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const never = () => new Promise<never>(() => {});
/** Settles once the clock has run on. */
async function after<T>(ms: number, pay: Promise<T>): Promise<T | Error> {
  const done = pay.catch((err: Error) => err);
  await vi.dynamicImportSettled(); // the wallet library loads on first use
  await vi.advanceTimersByTimeAsync(ms);
  return done;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a slow Spark payment", () => {
  beforeEach(async () => {
    sdk.history = [];
    sdk.latest = null;
    sdk.sends = 0;
    await initializeSdk("a".repeat(64), words, "k");
  });
  afterEach(() => disconnectWallet());

  it("is sent when the wallet's history shows it went through", async () => {
    sdk.send = never;
    sdk.history = [payment("completed")];
    expect(await after(20_000, sendSparkPayment(INVOICE))).toEqual({ preimage: "ff" });
    expect(sdk.sends).toBe(1);
  });

  it("isn't called failed while nobody knows", async () => {
    sdk.send = never;
    expect(await after(20_000, sendSparkPayment(INVOICE))).toBeInstanceOf(PaymentUnconfirmedError);
  });

  it("waits for a pending one to arrive", async () => {
    sdk.send = async () => ({ payment: payment("pending") });
    sdk.latest = payment("pending");
    const pay = sendSparkPayment(INVOICE);
    await vi.advanceTimersByTimeAsync(3000);
    sdk.latest = payment("completed");
    expect(await after(1000, pay)).toEqual({ preimage: "ff" });
  });

  it("isn't called sent when a pending one fails, or never settles", async () => {
    sdk.send = async () => ({ payment: payment("pending") });
    sdk.latest = payment("failed");
    expect(await after(1000, sendSparkPayment(INVOICE))).toMatchObject({ message: PAYMENT_FAILED });
    sdk.latest = payment("pending");
    expect(await after(17_000, sendSparkPayment(INVOICE))).toBeInstanceOf(PaymentUnconfirmedError);
  });

  it("doesn't wait for a payment on the blockchain", async () => {
    sdk.send = async () => ({ payment: payment("pending", "withdraw") });
    expect(await after(0, sendSparkPayment("bc1qexample"))).toEqual({ preimage: "" });
  });

  it("keeps the wallet's own reason when it says no", async () => {
    sdk.send = async () => Promise.reject(new Error("insufficient funds"));
    expect(await after(0, sendSparkPayment(INVOICE))).toMatchObject({ message: "insufficient funds" });
  });
});

describe("a slow Bitcoin Connect payment", () => {
  beforeEach(() => {
    bc.transactions = [];
    bitcoinConnect.enableBitcoinConnect();
  });
  const tx = { type: "outgoing", invoice: INVOICE, amount: 21, preimage: "ee", created_at: 1 };

  it("is sent, failed or unconfirmed by the wallet's history", async () => {
    bc.send = never;
    bc.transactions = [{ ...tx, state: "settled" }];
    expect(await after(30_000, bitcoinConnect.payWithBitcoinConnect(INVOICE))).toEqual({ preimage: "ee" });
    bc.transactions = [{ ...tx, state: "failed" }];
    expect(await after(30_000, bitcoinConnect.payWithBitcoinConnect(INVOICE))).toMatchObject({
      message: PAYMENT_FAILED,
    });
    bc.transactions = [];
    expect(await after(30_000, bitcoinConnect.payWithBitcoinConnect(INVOICE))).toBeInstanceOf(
      PaymentUnconfirmedError,
    );
  });

  it("treats the wallet library's own timeout the same, and a refusal as a refusal", async () => {
    bc.send = async () => Promise.reject(new Error("reply timeout: event 1234"));
    expect(await after(0, bitcoinConnect.payWithBitcoinConnect(INVOICE))).toBeInstanceOf(
      PaymentUnconfirmedError,
    );
    bc.send = async () => Promise.reject(new Error("not enough balance"));
    expect(await after(0, bitcoinConnect.payWithBitcoinConnect(INVOICE))).toMatchObject({
      message: "not enough balance",
    });
  });
});
