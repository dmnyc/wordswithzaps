import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PAYMENT_FAILED,
  PaymentUnconfirmedError,
  paymentErrorText,
  paymentInHistory,
  settleUnanswered,
} from "../../src/wallet/paymentOutcome";

type Entry = Awaited<ReturnType<Parameters<typeof paymentInHistory>[1]>>[number];
const entry = (over: Partial<Entry> = {}): Entry => ({
  type: "outgoing",
  invoice: "lnbc210n1abc",
  status: "succeeded",
  preimage: "ff",
  ...over,
});
const settle = (...entries: Entry[]) => settleUnanswered("LIGHTNING:LNBC210n1abc", async () => entries);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("a payment the wallet never answered for", () => {
  it("counts as sent once the wallet's history has it", async () => {
    await expect(settle(entry({ status: "failed" }), entry())).resolves.toEqual({ preimage: "ff" });
  });

  it("failed only when the history says so", async () => {
    await expect(settle(entry({ status: "failed" }))).rejects.toThrow(PAYMENT_FAILED);
    await expect(settle(entry({ status: "failed" }), entry({ status: "pending" }))).rejects.toThrow(
      PaymentUnconfirmedError,
    );
  });

  it("is unconfirmed when the history has nothing, breaks, or never comes", async () => {
    await expect(settle()).rejects.toThrow(PaymentUnconfirmedError);
    await expect(settle(entry({ invoice: "lnbc1other" }))).rejects.toThrow(PaymentUnconfirmedError);
    await expect(settle(entry({ type: "incoming" }))).rejects.toThrow(PaymentUnconfirmedError);
    await expect(
      settleUnanswered("lnbc1", () => Promise.reject(new Error("offline"))),
    ).rejects.toThrow(PaymentUnconfirmedError);
    const hung = expect(settleUnanswered("lnbc1", () => new Promise(() => {}))).rejects.toThrow(
      PaymentUnconfirmedError,
    );
    await vi.advanceTimersByTimeAsync(6000);
    await hung;
  });

  it("isn't called a failed zap", () => {
    expect(paymentErrorText(new PaymentUnconfirmedError())).not.toMatch(/failed/i);
    expect(paymentErrorText(new Error("no route"))).toBe("Zap failed: no route");
    expect(paymentErrorText(new Error("no route"), "GG zap failed")).toBe("GG zap failed: no route");
  });
});
