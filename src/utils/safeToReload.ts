import { isPaymentInFlight } from "../wallet/walletManager";
import { isBodyScrollLocked } from "../hooks/useBodyScrollLock";
import { isBusy } from "./busy";

const TYPED_IN =
  "textarea, [contenteditable='true'], input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=hidden])";

function textWaiting(): boolean {
  return Array.from(document.querySelectorAll<HTMLElement>(TYPED_IN)).some((el) => {
    const text = "value" in el ? String(el.value) : el.textContent;
    return Boolean(text?.trim());
  });
}

/** Nothing would be lost if the page reloaded now. */
export function safeToReload(): boolean {
  return (
    !isBusy() &&
    !isPaymentInFlight() &&
    !isBodyScrollLocked() &&
    !document.querySelector("[role=dialog], [data-wwz-overlay]") &&
    !textWaiting()
  );
}
