import { isStealth } from "../settings/theme";

/** Skip movement: the device asks for less of it, or stealth mode is on. */
export function prefersCalm(): boolean {
  if (typeof window === "undefined") return false;
  return isStealth() || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}
