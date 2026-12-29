import { isPaymentInFlight } from "../wallet/walletManager";

/** Whose session this browser has saved; every sign-in writes it last. */
const LAST_PUBKEY_KEY = "wwz_last_pubkey";
/** Lets the other tab finish writing, and a payment here finish. */
const RETRY_MS = 500;

let signInIdle = false;
/** Whether the sign-in screen is open with nothing started on it. */
export function setSignInIdle(idle: boolean): void {
  signInIdle = idle;
}

/**
 * Signed out, or in as someone else, in another tab of this browser: reload,
 * which opens whoever is signed in now. A sign-in that's under way here stays.
 */
export function followAccount(
  mine: () => string | null,
  reload: () => void = () => window.location.reload(),
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const check = () => {
    timer = null;
    const here = mine();
    const saved = localStorage.getItem(LAST_PUBKEY_KEY);
    if (saved === here || (!here && !signInIdle)) return;
    if (isPaymentInFlight()) timer = setTimeout(check, RETRY_MS);
    else reload();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== LAST_PUBKEY_KEY && event.key !== null) return;
    timer ??= setTimeout(check, RETRY_MS);
  };

  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener("storage", onStorage);
    if (timer) clearTimeout(timer);
  };
}
