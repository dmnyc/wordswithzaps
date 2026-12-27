type Bip39 = typeof import("bip39");

/** Loads bip39, which needs a Buffer. */
export async function getBip39(): Promise<Bip39> {
  if (typeof globalThis !== "undefined" && !(globalThis as { Buffer?: unknown }).Buffer) {
    const { Buffer } = await import("buffer");
    (globalThis as { Buffer?: unknown }).Buffer = Buffer;
  }
  return import("bip39");
}

const WORD_COUNTS = [12, 15, 18, 21, 24];
const LONGEST_WORD = 8;

/**
 * A recovery phrase as typed or pasted (capitals, line breaks, "1. word"),
 * cleaned up. Throws a message for the player when it can't be right, since
 * a wrong phrase could otherwise open a different, empty wallet.
 */
export async function readPhrase(typed: string): Promise<string> {
  const words = typed
    .normalize("NFKD")
    .toLowerCase()
    // Numbering, with or without a space after it. Not digits inside a word.
    .replace(/(^|\s)\d+[.):]*(?=\s|[a-z])/g, " ")
    .split(/[\s,;]+/)
    .filter(Boolean);
  if (!WORD_COUNTS.includes(words.length)) {
    throw new Error(
      `A recovery phrase has 12 to 24 words. This has ${words.length}.`,
    );
  }
  const { validateMnemonic, wordlists } = await getBip39();
  const known = new Set(wordlists.english);
  const unknown = words.find((word) => !known.has(word));
  if (unknown) {
    throw new Error(
      // Never repeat something long: it could be a pasted key.
      unknown.length <= LONGEST_WORD
        ? `"${unknown}" isn't a recovery phrase word. Check the spelling.`
        : "That isn't a recovery phrase. Check the words.",
    );
  }
  const phrase = words.join(" ");
  if (!validateMnemonic(phrase, wordlists.english)) {
    throw new Error("Those words don't match up. Check the spelling and order.");
  }
  return phrase;
}
