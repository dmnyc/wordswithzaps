import { useEffect, useSyncExternalStore } from "react";
import { CURRENCIES, useCurrency, type CurrencyCode } from "../settings/currency";

/**
 * What one bitcoin is worth in each currency. Only asked for once a player
 * picks a currency, and nothing about them or their balance is sent.
 */
export type Rates = Partial<Record<CurrencyCode, number>>;

const FRESH_MS = 5 * 60 * 1000;
/** An old price is worse than none: after this the balance goes back to sats. */
const USABLE_MS = 60 * 60 * 1000;
const RETRY_MS = 30 * 1000;
const TIMEOUT_MS = 8000;
const SATS_PER_BTC = 100_000_000;

/** Both answer with every currency at once. */
const SOURCES: { url: string; pick: (body: unknown) => unknown }[] = [
  {
    url: "https://api.yadio.io/exrates/BTC",
    pick: (body) => (body as { BTC?: unknown })?.BTC,
  },
  {
    url: "https://api.coinbase.com/v2/exchange-rates?currency=BTC",
    pick: (body) => (body as { data?: { rates?: unknown } })?.data?.rates,
  },
];

let rates: Rates | null = null;
let ratesAt = 0;
let triedAt = 0;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** The rates we know, or null when any are missing or make no sense. */
export function readRates(found: unknown): Rates | null {
  if (!found || typeof found !== "object") return null;
  const read: Rates = {};
  for (const { code } of CURRENCIES) {
    if (code === "SATS") continue;
    const rate = Number((found as Record<string, unknown>)[code]);
    if (!Number.isFinite(rate) || rate <= 0) return null;
    read[code] = rate;
  }
  return read;
}

async function fetchRates(): Promise<Rates | null> {
  for (const { url, pick } of SOURCES) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        signal: stop.signal,
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      const read = response.ok ? readRates(pick(await response.json())) : null;
      if (read) return read;
    } catch {
      // Try the next one.
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/** Gets new rates when the ones here are over five minutes old. */
export function refreshRates(): Promise<void> {
  const now = Date.now();
  if (pending) return pending;
  if ((rates && now - ratesAt < FRESH_MS) || now - triedAt < RETRY_MS) return Promise.resolve();
  triedAt = now;
  pending = fetchRates().then((read) => {
    pending = null;
    if (read) {
      rates = read;
      ratesAt = Date.now();
    } else if (rates && Date.now() - ratesAt > USABLE_MS) {
      rates = null;
    }
    listeners.forEach((listener) => listener());
  });
  return pending;
}

const getRates = () => rates;
const subscribeRates = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function fiatValue(sats: number, code: CurrencyCode, from: Rates | null): number | null {
  const rate = from?.[code];
  return rate ? (sats * rate) / SATS_PER_BTC : null;
}

/** "$24.50", "24,50 €", "￥3,860". `short` turns thousands into "$24.5k". */
export function formatFiat(value: number, code: CurrencyCode, short = false): string {
  const locale = CURRENCIES.find((c) => c.code === code)?.locale ?? "en-US";
  const money = (digits?: number) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      ...(digits === undefined
        ? {}
        : { minimumFractionDigits: digits, maximumFractionDigits: digits }),
    });
  const [size, letter] = value >= 999_950 ? [1_000_000, "M"] : [1000, "k"];
  if (!short || value < 1000) return money().format(value);
  // The letter goes right after the digits: some currencies put the sign last.
  const parts = money(1).formatToParts(value / size);
  const end = parts.map((p) => p.type).lastIndexOf("fraction");
  return parts.map((p, i) => (i === end ? p.value + letter : p.value)).join("");
}

/**
 * A sats amount in the player's currency, or null while it should be shown in
 * sats: that's what they picked, or there is no price to go by.
 */
export function useFiat(sats: number | null | undefined, short = false): string | null {
  const currency = useCurrency();
  const known = useSyncExternalStore(subscribeRates, getRates, () => null);
  const wanted = currency !== "SATS" && sats != null;

  useEffect(() => {
    if (!wanted) return;
    const check = () => {
      if (!document.hidden) void refreshRates();
    };
    check();
    const timer = setInterval(check, 60 * 1000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [wanted]);

  if (!wanted) return null;
  const value = fiatValue(sats, currency, known);
  return value === null ? null : formatFiat(value, currency, short);
}
