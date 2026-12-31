/**
 * Rizful's quick start: the player signs up there, copies a one-time code, and
 * the code is traded for an ordinary NWC connection string. Same exchange as
 * Sidecar and Jumble. Rizful holds the funds.
 */
import { parseNwcUri } from "./client";

const RIZFUL = "https://rizful.com";
export const RIZFUL_SIGNUP_URL = `${RIZFUL}/create-account`;
export const RIZFUL_CODE_URL = `${RIZFUL}/nostr_onboarding_auth_token/get_token`;
const RIZFUL_EXCHANGE_URL = `${RIZFUL}/nostr_onboarding_auth_token/post_for_secrets`;
const TIMEOUT_MS = 20_000;

const isAddress = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/**
 * The connection string for a one-time code, with the wallet's Lightning
 * address in it. The answer is untrusted: only a valid NWC string is accepted.
 */
export async function exchangeRizfulCode(code: string, pubkey: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let answer: { nwc_uri?: unknown; lightning_address?: unknown } | null;
  try {
    const res = await fetch(RIZFUL_EXCHANGE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      body: JSON.stringify({ secret_code: code.trim(), nostr_public_key: pubkey }),
      signal: controller.signal,
    });
    if (res.status >= 500) throw new Error("Rizful isn't working right now. Try again soon.");
    if (!res.ok) throw new Error("Rizful didn't accept that code. Get a new one and try again.");
    answer = await res.json().catch(() => null);
  } catch (error) {
    // fetch fails with a TypeError, a timeout with an AbortError.
    if (error instanceof TypeError || (error as Error)?.name === "AbortError") {
      throw new Error("Couldn't reach Rizful. Check your connection and try again.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }

  const uri = typeof answer?.nwc_uri === "string" ? answer.nwc_uri.trim() : "";
  const parsed = parseNwcUri(uri);
  if (!parsed) throw new Error("Rizful didn't return a wallet. Get a new code and try again.");
  const address =
    typeof answer?.lightning_address === "string" ? answer.lightning_address.trim() : "";
  if (parsed.lud16 || !isAddress(address)) return uri;
  return `${uri}${uri.includes("?") ? "&" : "?"}lud16=${encodeURIComponent(address)}`;
}
