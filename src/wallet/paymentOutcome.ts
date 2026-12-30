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

/**
 * A zap that stopped before the player's wallet was asked to pay, for a reason
 * that isn't theirs: the other player can't take zaps, or their wallet service
 * didn't come through. Zaps are optional, so this is news, not a failure.
 */
export class ZapNotSentError extends Error {
  constructor(
    message: string,
    /** Whether another try could work. */
    readonly canRetry = true,
  ) {
    super(message);
    this.name = "ZapNotSentError";
  }
}

export const NOT_SENT = "No sats were sent.";
export const notSetUpText = (name: string) => `${name} isn't set up for zaps yet.`;

/**
 * A loaded profile with nowhere to send a zap. One that hasn't loaded says
 * nothing: the zap is still offered.
 */
export const cantTakeZaps = (profile: { lud16?: string; lud06?: string } | null | undefined) =>
  Boolean(profile && !profile.lud16 && !profile.lud06);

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

const isNews = (err: unknown): err is Error =>
  err instanceof PaymentUnconfirmedError || err instanceof ZapNotSentError;

const reasonOf = (err: unknown): string =>
  err instanceof Error ? err.message : typeof err === "string" ? err : "";

/** The player said no in their wallet or signer. */
const saysDeclined = (reason: string): boolean =>
  /\b(user|you)\b.{0,12}\b(reject|declin|den(y|ied)|cancel)/i.test(reason);

/** What to tell the player when a payment throws: whose side it stopped on. */
export function paymentErrorText(err: unknown): string {
  if (isNews(err)) return err.message;
  const reason = reasonOf(err);
  if (saysDeclined(reason)) return `Zap canceled. ${NOT_SENT}`;
  if (err instanceof ZapPaymentError) {
    return !reason || reason === PAYMENT_FAILED
      ? `Your wallet couldn't pay. ${NOT_SENT}`
      : `Your wallet couldn't pay: ${reason}`;
  }
  return reason ? `Zap not sent: ${reason}` : "Zap not sent";
}

/** Red is for what could be our side; a wallet's or a player's "no" is news. */
export const paymentErrorTone = (err: unknown): "error" | "info" =>
  isNews(err) || err instanceof ZapPaymentError || saysDeclined(reasonOf(err)) ? "info" : "error";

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
 * `lead` goes before news that isn't an error, like "Turn sent."
 */
export function showZapError(
  onToast: ShowToast | undefined,
  err: unknown,
  again: (invoice: string | undefined) => unknown,
  lead?: string,
): void {
  const final =
    err instanceof PaymentUnconfirmedError || (err instanceof ZapNotSentError && !err.canRetry);
  onToast?.(
    lead && err instanceof ZapNotSentError
      ? `${lead} ${paymentErrorText(err)}`
      : paymentErrorText(err),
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
