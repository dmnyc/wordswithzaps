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
