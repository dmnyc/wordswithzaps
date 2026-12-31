import { useSyncExternalStore } from "react";

/**
 * What the wallet balance is shown in. Kept on this device only, and always
 * sats until the player picks something else.
 */
export type CurrencyCode =
  | "SATS"
  | "USD"
  | "EUR"
  | "GBP"
  | "JPY"
  | "CAD"
  | "AUD"
  | "CHF"
  | "CNY"
  | "BRL";

export interface Currency {
  code: CurrencyCode;
  name: string;
  locale: string;
}

/** The same list, in the same order, as Zap Cooking. */
export const CURRENCIES: Currency[] = [
  { code: "SATS", name: "Satoshis", locale: "en-US" },
  { code: "USD", name: "US Dollar", locale: "en-US" },
  { code: "EUR", name: "Euro", locale: "de-DE" },
  { code: "GBP", name: "British Pound", locale: "en-GB" },
  { code: "JPY", name: "Japanese Yen", locale: "ja-JP" },
  { code: "CAD", name: "Canadian Dollar", locale: "en-CA" },
  { code: "AUD", name: "Australian Dollar", locale: "en-AU" },
  { code: "CHF", name: "Swiss Franc", locale: "de-CH" },
  { code: "CNY", name: "Chinese Yuan", locale: "zh-CN" },
  { code: "BRL", name: "Brazilian Real", locale: "pt-BR" },
];

export const CURRENCY_KEY = "wwz_currency";
/** The one to go back to when the balance is tapped while it shows sats. */
export const LAST_FIAT_KEY = "wwz_last_fiat";

const listeners = new Set<() => void>();
/** What the player chose here, for when it can't be saved. */
const unsaved = new Map<string, CurrencyCode>();

function read(key: string): CurrencyCode | null {
  const held = unsaved.get(key);
  if (held) return held;
  try {
    const saved = localStorage.getItem(key);
    return CURRENCIES.find((c) => c.code === saved)?.code ?? null;
  } catch {
    return null;
  }
}

function save(key: string, code: CurrencyCode): void {
  try {
    localStorage.setItem(key, code);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, code);
  }
}

export function getCurrency(): CurrencyCode {
  return read(CURRENCY_KEY) ?? "SATS";
}

export function setCurrency(code: CurrencyCode): void {
  save(CURRENCY_KEY, code);
  if (code !== "SATS") save(LAST_FIAT_KEY, code);
  listeners.forEach((listener) => listener());
}

/** Sats to the last currency picked (US dollars at first), or back to sats. */
export function switchCurrency(): void {
  const last = read(LAST_FIAT_KEY);
  setCurrency(getCurrency() !== "SATS" ? "SATS" : last && last !== "SATS" ? last : "USD");
}

export function subscribeCurrency(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useCurrency(): CurrencyCode {
  return useSyncExternalStore(subscribeCurrency, getCurrency, () => "SATS");
}

// Changed in another tab.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === CURRENCY_KEY) listeners.forEach((listener) => listener());
  });
}
