import { getDictionary } from "./Dictionary";
// The name changes with the contents, so browsers can keep it without asking
// whether it's current (see vercel.json).
import builtInUrl from "../dictionaries/wwzwords1.txt?url";

/** Give up on a download that has stalled. Long enough for a very slow phone. */
const TIMEOUT_MS = 120_000;
const FIRST_WAIT_MS = 2_000;
const LONGEST_WAIT_MS = 30_000;
/** When to ask again after getting another version's list. */
const WRONG_LIST_WAITS_MS = [5_000, 30_000, 120_000];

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

/**
 * While an update goes live, the new list's address can briefly answer with the
 * old list, which the browser then keeps. The game is playable meanwhile, so
 * ask again quietly, a few times at most.
 */
async function replaceWrongList(url: string, wordCount: number): Promise<void> {
  const dictionary = getDictionary();
  for (const wait of WRONG_LIST_WAITS_MS) {
    if (dictionary.getWordCount() === wordCount) return;
    await waitToRetry(wait);
    try {
      await dictionary.loadFromUrl(url, { cache: "reload" });
    } catch (err) {
      console.warn("Word list not updated:", err);
    }
  }
}

let loading: Promise<void> | null = null;

/**
 * Load the word list, trying until it arrives. Nobody can play without it.
 * `wordCount` is how many words this version's list has.
 */
export function loadWordList(
  url: string = builtInUrl,
  wordCount: number | undefined = import.meta.env.VITE_WORD_COUNT,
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
    if (wordCount) void replaceWrongList(url, wordCount);
  })();
  return loading;
}
