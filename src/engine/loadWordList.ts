import { getDictionary } from "./Dictionary";
// The name changes with the contents, so browsers can keep it without asking
// whether it's current (see vercel.json).
import builtInUrl from "../dictionaries/wwzwords1.txt?url";

/** Give up on a download that has stalled. Long enough for a very slow phone. */
const TIMEOUT_MS = 120_000;
const FIRST_WAIT_MS = 2_000;
const LONGEST_WAIT_MS = 30_000;

/** Wait before another try, or less if the connection comes back. */
function waitToRetry(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener("online", done);
  });
}

let loading: Promise<void> | null = null;

/** Load the word list, trying until it arrives. Nobody can play without it. */
export function loadWordList(
  url: string = import.meta.env.VITE_DICTIONARY_URL || builtInUrl,
): Promise<void> {
  loading ??= (async () => {
    const dictionary = getDictionary();
    let wait = FIRST_WAIT_MS;
    for (let retry = false; !dictionary.isLoaded(); retry = true) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        await dictionary.loadFromUrl(url, {
          signal: controller.signal,
          // A failed answer may have been kept too: ask the server again.
          ...(retry && { cache: "reload" as const }),
        });
      } catch (err) {
        console.warn("Word list not loaded, trying again:", err);
        await waitToRetry(wait);
        wait = Math.min(wait * 2, LONGEST_WAIT_MS);
      } finally {
        clearTimeout(timer);
      }
    }
  })();
  return loading;
}
