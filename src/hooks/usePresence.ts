import { useEffect, useState } from "react";

export type PresenceState = "opening" | "open" | "closing";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Keeps an element mounted long enough to animate in and out.
 *
 * - `mounted`: render the element while this is true.
 * - `state`: "opening" for the first frame (resting pre-open styles), then
 *   "open", then "closing" for `exitMs` after `open` turns false.
 *
 * Map the state to the transition classes: "open" → `is-open`,
 * "closing" → `is-closing`.
 */
export function usePresence(
  open: boolean,
  exitMs: number,
): { mounted: boolean; state: PresenceState } {
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<PresenceState>(open ? "opening" : "closing");

  useEffect(() => {
    if (open) {
      setMounted(true);
      setState("opening");
      // Two frames: the first paints the pre-open styles, the second
      // switches to "open" so the browser has something to transition from.
      let second = 0;
      const first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => setState("open"));
      });
      return () => {
        cancelAnimationFrame(first);
        cancelAnimationFrame(second);
      };
    }

    setState("closing");
    const delay = prefersReducedMotion() ? 0 : exitMs;
    const timer = window.setTimeout(() => setMounted(false), delay);
    return () => window.clearTimeout(timer);
  }, [open, exitMs]);

  return { mounted, state };
}

/** Class names for a presence state: "is-open" / "is-closing" / "". */
export function presenceClass(state: PresenceState): string {
  if (state === "open") return "is-open";
  if (state === "closing") return "is-closing";
  return "";
}
