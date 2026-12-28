/**
 * The wallet inside Sidecar or Coaster (window.webln), so their users can zap
 * without connecting one here. The extension shows its own card for a payment
 * and does the asking; this only hands it the invoice.
 *
 * Only these two are used unasked: their `enable()` answers without a popup,
 * and says no when the account has no wallet. Others would prompt on load.
 *
 * Reading the balance does ask, once per browser session, so a "no" is
 * remembered until the player asks to see it.
 */
import { getCurrentUser } from "../nostr/client";
import { isAnonymousPubkey } from "../stores/anonymousStore";
import { PaymentUnconfirmedError } from "./paymentOutcome";

interface ExtensionProvider {
  enable: () => Promise<{ enabled?: boolean } | void>;
  getBalance: () => Promise<{ balance?: number } | void>;
  sendPayment: (invoice: string) => Promise<{ preimage?: string } | void>;
  isSidecar?: boolean;
  isCoaster?: boolean;
}

export type ExtensionWalletName = "Sidecar" | "Coaster";

/** Longer than the 3 minutes the extensions allow themselves to answer. */
const PAYMENT_MS = 200_000;

const BALANCE_DECLINED_KEY = "wwz_extension_balance_declined";

let ready: ExtensionWalletName | null = null;
let balance: number | null = null;
/** Whose balance it is: signing in as someone else must not show it. */
let balanceFor: string | null = null;
/** Asked for already in this page, so it isn't asked for again unprompted. */
let askedFor: string | null = null;
let reading: Promise<void> | null = null;
let started = false;
let checkSeq = 0;
const listeners = new Set<() => void>();

function provider(): { name: ExtensionWalletName; webln: ExtensionProvider } | null {
  if (typeof window === "undefined") return null;
  const webln = (window as unknown as { webln?: ExtensionProvider }).webln;
  if (webln?.isSidecar) return { name: "Sidecar", webln };
  if (webln?.isCoaster) return { name: "Coaster", webln };
  return null;
}

const notify = () => listeners.forEach((l) => l());

function setReady(next: ExtensionWalletName | null): void {
  if (next === ready) return;
  ready = next;
  balance = null;
  notify();
}

function balanceDeclined(): boolean {
  try {
    return localStorage.getItem(BALANCE_DECLINED_KEY) === "1";
  } catch {
    return false;
  }
}

function setBalanceDeclined(declined: boolean): void {
  try {
    if (declined) localStorage.setItem(BALANCE_DECLINED_KEY, "1");
    else localStorage.removeItem(BALANCE_DECLINED_KEY);
  } catch {
    // Storage blocked: only remembered for this page.
  }
}

/** In sats, once the player has let the extension share it. */
export function getExtensionBalance(): number | null {
  const pubkey = getCurrentUser()?.pubkey;
  return getExtensionWallet() && pubkey && pubkey === balanceFor ? balance : null;
}

/** Changes whenever what the screens show would. */
export const extensionWalletSnapshot = (): string =>
  `${getExtensionWallet()}:${getExtensionBalance()}`;

/**
 * Read the balance. `first` is the one unprompted ask, `again` only follows an
 * earlier yes, and `player` is the player pressing Show balance.
 */
export async function readExtensionBalance(why: "first" | "again" | "player"): Promise<void> {
  const pubkey = getCurrentUser()?.pubkey;
  const found = provider();
  if (!pubkey || !found || !getExtensionWallet()) return;
  if (why === "again" && getExtensionBalance() === null) return;
  if (why === "first" && (askedFor === pubkey || balanceDeclined())) return;
  if (reading) return reading;
  askedFor = pubkey;
  reading = (async () => {
    try {
      const result = await found.webln.getBalance();
      const sats = result?.balance;
      if (typeof sats !== "number" || !Number.isFinite(sats)) return;
      balance = sats;
      balanceFor = pubkey;
      setBalanceDeclined(false);
      notify();
    } catch (err) {
      // Anything but a "no" (locked, slow wallet) may work on the next visit.
      if (/rejected/i.test(err instanceof Error ? err.message : "")) setBalanceDeclined(true);
    } finally {
      reading = null;
    }
  })();
  return reading;
}

/** The extension that can pay for the signed-in player. Never for anonymous ones. */
export function getExtensionWallet(): ExtensionWalletName | null {
  return isAnonymousPubkey(getCurrentUser()?.pubkey) ? null : ready;
}

export function subscribeToExtensionWallet(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Ask again: a wallet may have been added or removed in the extension. */
export async function checkExtensionWallet(): Promise<void> {
  const seq = ++checkSeq;
  const found = provider();
  let next: ExtensionWalletName | null = null;
  if (found) {
    try {
      const answer = await found.webln.enable();
      if (!answer || answer.enabled !== false) next = found.name;
    } catch {
      // No wallet in it, or this site is blocked there.
    }
  }
  if (seq === checkSeq) setReady(next);
}

export function startExtensionWallet(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const check = () => void checkExtensionWallet();
  window.addEventListener("webln:ready", check);
  // Back from the extension's own panel or another tab.
  window.addEventListener("focus", check);
  check();
}

/**
 * Errors after which the payment may still go through. Everything else these
 * extensions say means nothing was sent: declined, too large, no balance.
 */
const MAY_HAVE_PAID =
  /respond in time|lost the connection|could not read wallet response|connection was closed|(port|channel) closed|status unknown|may (still )?have gone|whether it went|can't reach your wallet's relay/i;

export async function payWithExtension(invoice: string): Promise<{ preimage: string }> {
  const found = provider();
  if (!found) throw new Error("No wallet connected");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      found.webln.sendPayment(invoice),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new PaymentUnconfirmedError()), PAYMENT_MS);
      }),
    ]);
    return { preimage: result?.preimage ?? "" };
  } catch (err) {
    void checkExtensionWallet();
    if (err instanceof PaymentUnconfirmedError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    if (MAY_HAVE_PAID.test(message)) throw new PaymentUnconfirmedError();
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
