import { useEffect } from "react";
import { startBusy } from "../utils/busy";

/** Keep the page from updating by itself while `busy` is true. */
export function useBusy(busy: boolean): void {
  useEffect(() => (busy ? startBusy() : undefined), [busy]);
}
