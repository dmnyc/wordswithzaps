import { prefersCalm } from "../utils/calm";

/** The day the sign-in logo last shuffled itself into place on this device. */
const SEEN_KEY = "wwz_intro_logo_day";

/** `waiting`: about to play. `done`: the plain logo. */
export type IntroState = "waiting" | "playing" | "done";

let state: IntroState | null = null;
const listeners = new Set<() => void>();

/** The player's own calendar day, not UTC's. */
export function localDay(now = new Date()): string {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

function seenToday(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === localDay();
  } catch {
    // Nowhere to remember it, so it would play on every visit.
    return true;
  }
}

/** Decided once per page load. */
export function getIntroState(): IntroState {
  state ??= prefersCalm() || seenToday() ? "done" : "waiting";
  return state;
}

export function subscribeToIntro(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function set(next: IntroState) {
  if (getIntroState() === next) return;
  state = next;
  listeners.forEach((listener) => listener());
}

export function startIntro(): void {
  if (getIntroState() === "waiting") set("playing");
}

/** Over, or skipped. Counts for today only if it got to play. */
export function finishIntro(): void {
  if (getIntroState() === "playing") {
    try {
      localStorage.setItem(SEEN_KEY, localDay());
    } catch {
      // It may play again; nothing else depends on it.
    }
  }
  set("done");
}
