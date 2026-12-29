/**
 * Whether something is under way that a reload would cut off or lose: a move
 * being sent, a signer being asked, tiles waiting on the board.
 */
let count = 0;

export const isBusy = (): boolean => count > 0;

/** Busy from now until the returned function is called. */
export function startBusy(): () => void {
  count++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    count--;
  };
}

export async function whileBusy<T>(run: () => Promise<T>): Promise<T> {
  const stop = startBusy();
  try {
    return await run();
  } finally {
    stop();
  }
}
