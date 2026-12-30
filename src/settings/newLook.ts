import { useSyncExternalStore } from "react";

/**
 * The 2.0 look. Styles hang off :root[data-look="2"]; artwork asks
 * useNewLook(). App.tsx turns it on for testers, and for everyone at release.
 */
const listeners = new Set<() => void>();

export function setNewLook(on: boolean): void {
  if (on === isNewLook()) return;
  if (on) document.documentElement.dataset.look = "2";
  else delete document.documentElement.dataset.look;
  listeners.forEach((listener) => listener());
}

export function isNewLook(): boolean {
  return document.documentElement.dataset.look === "2";
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNewLook(): boolean {
  return useSyncExternalStore(subscribe, isNewLook, () => false);
}
