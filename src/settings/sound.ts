import { useSyncExternalStore } from "react";

/**
 * Sounds on or off. Kept on this device only, like stealth mode: a phone and
 * a computer can differ.
 */
export const SOUND_KEY = "wwz_sound";
const listeners = new Set<() => void>();
/** What the player chose here, for when it can't be saved. */
let chosen: boolean | null = null;

export function getSoundOn(): boolean {
  if (chosen !== null) return chosen;
  try {
    return localStorage.getItem(SOUND_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setSoundOn(on: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, on ? "1" : "0");
    chosen = null;
  } catch {
    chosen = on;
  }
  listeners.forEach((listener) => listener());
}

export function subscribeSound(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useSoundOn(): boolean {
  return useSyncExternalStore(subscribeSound, getSoundOn, () => true);
}

// Changed in another tab.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === SOUND_KEY) listeners.forEach((listener) => listener());
  });
}
