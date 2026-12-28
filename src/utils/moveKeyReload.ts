/**
 * A just-installed extension only shows up after a reload. This brings
 * "Move your key" back afterward, once.
 */
const KEY = "wwz_move_key_reload";

export function reloadToMoveKey(): void {
  try {
    sessionStorage.setItem(KEY, "1");
  } catch {
    // Storage blocked: the menu item still works after the reload.
  }
  window.location.reload();
}

let taken: boolean | null = null;

export function takeMoveKeyReload(): boolean {
  if (taken === null) {
    try {
      taken = sessionStorage.getItem(KEY) === "1";
      sessionStorage.removeItem(KEY);
    } catch {
      taken = false;
    }
  }
  return taken;
}
