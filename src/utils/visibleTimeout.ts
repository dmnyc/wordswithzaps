/**
 * Timers that only run while the page is on screen.
 *
 * Approving on the same phone means leaving this page for the signer app. The
 * browser freezes the page meanwhile, and an ordinary timer is overdue the
 * moment the player comes back, before the answer can be picked up.
 */

const TICK_MS = 500;

function pageHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

/** Call `onTimeout` after `ms` on screen. Returns a function that stops it. */
export function startVisibleTimer(ms: number, onTimeout: () => void): () => void {
  let left = ms;
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    // A longer gap means the page was frozen: count one tick, not the gap.
    const passed = Math.min(now - last, TICK_MS * 2);
    last = now;
    if (pageHidden()) return;
    left -= passed;
    if (left > 0) return;
    clearInterval(timer);
    onTimeout();
  }, Math.min(TICK_MS, ms));
  return () => clearInterval(timer);
}

/** Reject with `message` if `promise` takes longer than `ms` on screen. */
export function withVisibleTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = startVisibleTimer(ms, () => reject(new Error(message)));
    promise.then(
      (value) => {
        stop();
        resolve(value);
      },
      (err) => {
        stop();
        reject(err);
      },
    );
  });
}
