import { isStealth } from "../settings/theme";

/**
 * Chrome on Android has `Notification` but throws when a page creates one
 * (only a service worker may), so a player there is never asked to allow them.
 */
const cantNotify = () =>
  typeof window === "undefined" ||
  !("Notification" in window) ||
  /Android.*Chrome\//.test(navigator.userAgent);

/** Asks once whether we may say when it's the player's turn. */
export function askToNotify(): void {
  if (cantNotify() || Notification.permission !== "default") return;
  try {
    // Old Safari returns nothing here.
    void Notification.requestPermission()?.catch(() => {});
  } catch {
    // Notices are extra: the game works without them.
  }
}

/** Says it's the player's turn. A browser that refuses must never stop the game. */
export function notifyTurn(): void {
  if (cantNotify() || Notification.permission !== "granted") return;
  try {
    if (isStealth()) {
      new Notification("WWZ", { body: "Your turn", silent: true });
      return;
    }
    new Notification("Words With Zaps", {
      body: "It's your turn!",
      icon: "/assets/wwz_logo_stack.svg",
    });
  } catch (error) {
    console.warn("[Game] Couldn't show the turn notice:", error);
  }
}
