import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BTC = { USD: 50000, EUR: 48000, GBP: 40000, JPY: 8000000, CAD: 70000, AUD: 78000, CHF: 44000, CNY: 340000, BRL: 290000 };
const plain = (text: string) => text.replace(/\s/g, " ");
const answer = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;

let rates: typeof import("../../src/wallet/exchangeRates");
let currency: typeof import("../../src/settings/currency");

beforeEach(async () => {
  vi.resetModules();
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
  });
  rates = await import("../../src/wallet/exchangeRates");
  currency = await import("../../src/settings/currency");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("picking a currency", () => {
  it("starts in sats and ignores a saved value it doesn't know", () => {
    expect(currency.getCurrency()).toBe("SATS");
    localStorage.setItem(currency.CURRENCY_KEY, "XXX");
    expect(currency.getCurrency()).toBe("SATS");
  });

  it("switches between sats and the last currency picked", () => {
    currency.switchCurrency();
    expect(currency.getCurrency()).toBe("USD");
    currency.setCurrency("EUR");
    currency.switchCurrency();
    expect(currency.getCurrency()).toBe("SATS");
    currency.switchCurrency();
    expect(currency.getCurrency()).toBe("EUR");
  });

  it("still works when nothing can be saved", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("full");
      },
    });
    currency.setCurrency("GBP");
    expect(currency.getCurrency()).toBe("GBP");
    currency.switchCurrency();
    currency.switchCurrency();
    expect(currency.getCurrency()).toBe("GBP");
  });
});

describe("rates", () => {
  it("reads numbers and text, and refuses missing or senseless rates", () => {
    expect(rates.readRates(BTC)?.EUR).toBe(48000);
    expect(rates.readRates({ ...BTC, USD: "50000.5" })?.USD).toBe(50000.5);
    expect(rates.readRates({ ...BTC, BRL: 0 })).toBeNull();
    expect(rates.readRates({ USD: 50000 })).toBeNull();
    expect(rates.readRates(undefined)).toBeNull();
  });

  it("asks once for several callers, and not again while fresh", async () => {
    const fetch = vi.fn(async () => answer({ BTC }));
    vi.stubGlobal("fetch", fetch);
    await Promise.all([rates.refreshRates(), rates.refreshRates()]);
    await rates.refreshRates();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("asks the second source when the first fails", async () => {
    const fetch = vi.fn(async (url: string) =>
      url.includes("yadio") ? answer({}, false) : answer({ data: { rates: BTC } }),
    );
    vi.stubGlobal("fetch", fetch);
    await rates.refreshRates();
    expect(fetch).toHaveBeenCalledTimes(2);
    // Fresh rates are in: nobody is asked again.
    await rates.refreshRates();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("waits before trying again when both fail", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_000_000_000 });
    const fetch = vi.fn(async () => Promise.reject(new Error("offline")));
    vi.stubGlobal("fetch", fetch);
    await rates.refreshRates();
    await rates.refreshRates();
    expect(fetch).toHaveBeenCalledTimes(2);
    vi.setSystemTime(1_000_031_000);
    await rates.refreshRates();
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});

describe("amounts", () => {
  it("converts sats", () => {
    expect(rates.fiatValue(100_000, "USD", BTC)).toBe(50);
    expect(rates.fiatValue(0, "USD", BTC)).toBe(0);
    expect(rates.fiatValue(100, "USD", null)).toBeNull();
    expect(rates.fiatValue(100, "SATS", BTC)).toBeNull();
  });

  it("writes each currency its own way", () => {
    expect(rates.formatFiat(24.5, "USD")).toBe("$24.50");
    expect(plain(rates.formatFiat(1234.5, "EUR"))).toBe("1.234,50 €");
    expect(rates.formatFiat(3860.4, "JPY")).toMatch(/^.3,860$/);
  });

  it("shortens thousands for the top bar", () => {
    expect(rates.formatFiat(999.4, "USD", true)).toBe("$999.40");
    expect(rates.formatFiat(24_530, "USD", true)).toBe("$24.5k");
    expect(rates.formatFiat(999_960, "USD", true)).toBe("$1.0M");
    expect(plain(rates.formatFiat(24_530, "EUR", true))).toBe("24,5k €");
  });
});
