/**
 * What became of a payment the wallet hasn't answered for.
 *
 * A wallet that goes quiet may still pay. Calling that "failed" invites another
 * try, and a new zap is a new invoice, so both could be paid. The wallet's own
 * history settles it; when that can't, the player is told to look first.
 */

/** Sent to the wallet, but not known to have gone through or failed. */
export class PaymentUnconfirmedError extends Error {
  constructor() {
    super("Your wallet hasn't confirmed this yet. Check it before trying again.");
    this.name = "PaymentUnconfirmedError";
  }
}

/**
 * A zap whose invoice reached the wallet and wasn't paid, as far as the wallet
 * says. Another try pays the same invoice: it can only be paid once, so a wallet
 * that was wrong about that can't make the player pay twice.
 */
export class ZapPaymentError extends Error {
  constructor(
    message: string,
    readonly invoice: string,
  ) {
    super(message);
    this.name = "ZapPaymentError";
  }
}

/** A wallet turning down an invoice because it was paid the first time. */
export const saysAlreadyPaid = (message: string | undefined): boolean =>
  /already\b.{0,20}\bpaid|alreadypaid/i.test(message ?? "");

export const NO_LIGHTNING_ADDRESS = "Recipient has no Lightning address configured";

export const PAYMENT_FAILED = "The payment didn't go through. No sats were sent.";

/** How long to wait for the wallet's history. */
const HISTORY_TIMEOUT_MS = 6000;

interface HistoryEntry {
  type: "incoming" | "outgoing";
  invoice?: string;
  preimage?: string;
  status: "pending" | "succeeded" | "failed";
}

type Outcome =
  | { status: "succeeded"; preimage: string }
  | { status: "pending" | "failed" | "unknown" };

const sameInvoice = (invoice: string) => invoice.trim().replace(/^lightning:/i, "").toLowerCase();

/** Look an invoice up in the wallet's recent payments. Never throws. */
export async function paymentInHistory(
  invoice: string | undefined,
  list: () => Promise<HistoryEntry[]>,
): Promise<Outcome> {
  if (!invoice) return { status: "unknown" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const entries = await Promise.race([
      list(),
      new Promise<HistoryEntry[]>((resolve) => {
        timer = setTimeout(() => resolve([]), HISTORY_TIMEOUT_MS);
      }),
    ]);
    const mine = entries.filter(
      (e) => e.type === "outgoing" && e.invoice && sameInvoice(e.invoice) === sameInvoice(invoice),
    );
    const paid = mine.find((e) => e.status === "succeeded");
    if (paid) return { status: "succeeded", preimage: paid.preimage ?? "" };
    // An invoice can be tried more than once: one try still going outweighs a failed one.
    if (mine.some((e) => e.status === "pending")) return { status: "pending" };
    return { status: mine.length > 0 ? "failed" : "unknown" };
  } catch {
    return { status: "unknown" };
  } finally {
    clearTimeout(timer);
  }
}

/** Settle a payment the wallet never answered for: paid, or an error that says what's known. */
export async function settleUnanswered(
  invoice: string | undefined,
  list: () => Promise<HistoryEntry[]>,
): Promise<{ preimage: string }> {
  const outcome = await paymentInHistory(invoice, list);
  if (outcome.status === "succeeded") return { preimage: outcome.preimage };
  if (outcome.status === "failed") throw new Error(PAYMENT_FAILED);
  throw new PaymentUnconfirmedError();
}

/** What to tell the player when a payment throws. An unconfirmed one hasn't failed. */
export function paymentErrorText(err: unknown, label = "Zap failed"): string {
  if (err instanceof PaymentUnconfirmedError) return err.message;
  const reason = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return reason ? `${label}: ${reason}` : label;
}

export const paymentErrorTone = (err: unknown): "error" | "info" =>
  err instanceof PaymentUnconfirmedError ? "info" : "error";

export type ToastTone = "success" | "error" | "info";
/** A button in a toast. Pressing it closes the toast. */
export interface ToastAction {
  label: string;
  onClick: () => void;
}
export type ShowToast = (message: string, tone?: ToastTone, action?: ToastAction) => void;

/**
 * Say why a zap didn't go through, with a "Try again" button unless it may still
 * arrive or can't work. `again` gets the invoice to pay, if there was one.
 */
export function showZapError(
  onToast: ShowToast | undefined,
  err: unknown,
  again: (invoice: string | undefined) => unknown,
): void {
  const final =
    err instanceof PaymentUnconfirmedError ||
    (err instanceof Error && err.message === NO_LIGHTNING_ADDRESS);
  onToast?.(
    paymentErrorText(err),
    paymentErrorTone(err),
    final
      ? undefined
      : {
          label: "Try again",
          onClick: () => {
            onToast("Sending your zap…", "info");
            void again(err instanceof ZapPaymentError ? err.invoice : undefined);
          },
        },
  );
}
