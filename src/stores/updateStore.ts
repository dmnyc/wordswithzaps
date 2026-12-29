/**
 * Notices when a newer version of the game is live than the one on screen, for
 * pages left open for days. Every build has a version.json (vite.config.ts).
 */
import { APP_VERSION } from "../version";

const CHECK_EVERY_MS = 30 * 60_000;
/** Coming back to the page checks too, but not more often than this. */
const MIN_GAP_MS = 10 * 60_000;
const FETCH_TIMEOUT_MS = 5_000;
/** After "not now", however many versions come out. */
const QUIET_MS = 24 * 60 * 60_000;

/** "1.13.0+78" as numbers, or null when it isn't a version. */
function parts(version: string): number[] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:\+(\d+))?$/.exec(version);
  return match && match.slice(1).map((n) => Number(n ?? 0));
}

/** Whether `live` came out after `current`. Build numbers (+N) count. */
export function isNewerVersion(live: string, current: string): boolean {
  const a = parts(live);
  const b = parts(current);
  if (!a || !b) return false;
  const i = a.findIndex((n, at) => n !== b[at]);
  return i >= 0 && a[i] > b[i];
}

/** The newer version that's live, or null. */
let ready: string | null = null;
let checkedAt = 0;
let quietUntil = 0;
const listeners = new Set<() => void>();

function setReady(value: string | null): void {
  if (ready === value) return;
  ready = value;
  listeners.forEach((listener) => listener());
}

export const getReadyUpdate = (): string | null => ready;

export function subscribeUpdate(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function dismissUpdate(): void {
  quietUntil = Date.now() + QUIET_MS;
  setReady(null);
}

/** The version that's live if it's newer, null if not, undefined if unknown. */
async function fetchNewer(current: string): Promise<string | null | undefined> {
  try {
    const response = await fetch("/version.json", {
      cache: "no-store",
      signal: AbortSignal.timeout?.(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    const { version } = (await response.json()) as { version?: unknown };
    return typeof version === "string" && isNewerVersion(version, current) ? version : null;
  } catch {
    // Offline, or no version.json (the dev server). Try again next time.
    return undefined;
  }
}

async function check(current: string): Promise<void> {
  const now = Date.now();
  if (document.hidden || now < quietUntil || now - checkedAt < MIN_GAP_MS) return;
  checkedAt = now;
  const newer = await fetchNewer(current);
  // Unknown, or dismissed while this was on its way.
  if (newer === undefined || Date.now() < quietUntil) return;
  setReady(newer);
}

/**
 * Something didn't load: is it because a newer version is live? Asks right
 * away, even after "not now". Null when it isn't, or can't be told.
 */
export async function checkUpdateNow(current: string = APP_VERSION): Promise<string | null> {
  return (await fetchNewer(current)) ?? null;
}

/**
 * Say something readable when part of the app can't be loaded, instead of the
 * browser's own words with a file address in them. Vite sends this event for
 * every import() that fails, before the error reaches whoever asked.
 */
export function nameFailedLoads(event: Event): void {
  const err = (event as Event & { payload?: unknown }).payload;
  if (err instanceof Error) err.message = "That didn't load. Reload the page and try again.";
}

/** Check now and then while the page is open. Returns a function that stops. */
export function startUpdateChecks(current: string = APP_VERSION): () => void {
  // The page has only just loaded, so it's the newest there is.
  checkedAt = Date.now();
  const run = () => void check(current);
  const timer = setInterval(run, CHECK_EVERY_MS);
  document.addEventListener("visibilitychange", run);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", run);
  };
}
