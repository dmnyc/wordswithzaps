/**
 * Who each account on this device has been asked to follow, so nobody is asked
 * about the same person twice. Not synced: synced settings are public, and
 * this would say whom you chose not to follow.
 */
// Named for when only "Not now" was kept; those answers still count.
const KEY = "wwz_follow_declined";
const MAX = 500;

const pairOf = (me: string, them: string) => `${me}:${them}`;

function read(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export const wasAskedToFollow = (me: string, them: string) => read().includes(pairOf(me, them));

export function markAskedToFollow(me: string, them: string): void {
  const pair = pairOf(me, them);
  try {
    localStorage.setItem(KEY, JSON.stringify([...read().filter((p) => p !== pair), pair].slice(-MAX)));
  } catch {
    // Storage blocked: they may be asked again next time.
  }
}
