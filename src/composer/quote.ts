/**
 * A post quoted in a note being written. Pasting nothing but a post's address
 * attaches the post, shown as a card that goes out above or below the images.
 * One per note. Ported from Sidecar's composer.
 */
import { nip19 } from "nostr-tools";

export interface AttachedQuote {
  /** The post's address, as published: `nostr:nevent1…`. */
  ref: string;
  /** Before the images instead of after them. */
  first: boolean;
}

const REF = "(?:nostr:)?(?:nevent|note|naddr)1[02-9ac-hj-np-z]+";
const REF_WORD_RE = new RegExp(`^${REF}$`, "i");

function normalRef(word: string): string | null {
  if (!REF_WORD_RE.test(word)) return null;
  const code = word.replace(/^nostr:/i, "").toLowerCase();
  try {
    nip19.decode(code);
  } catch {
    return null; // cut short or mistyped
  }
  return `nostr:${code}`;
}

/** The one post these words name, however often; null for anything else. */
function onlyRef(words: string[]): string | null {
  const refs = new Set(words.map(normalRef));
  const [ref] = refs;
  return refs.size === 1 ? (ref ?? null) : null;
}

const wordsOf = (text: string) => text.trim().split(/\s+/).filter(Boolean);

/** The post a paste is, when it's nothing but its address. */
export function quoteFromPaste(text: string): string | null {
  return onlyRef(wordsOf(text));
}

/** The post a text ends on, on lines of its own, and the text before it. */
export function takeTrailingQuote(text: string): { head: string; ref: string } | null {
  const lines = text.trimEnd().split("\n");
  let at = lines.length;
  while (at > 0 && wordsOf(lines[at - 1]).every((w) => normalRef(w) !== null)) at--;
  const ref = onlyRef(wordsOf(lines.slice(at).join("\n")));
  return ref ? { head: lines.slice(0, at).join("\n").trimEnd(), ref } : null;
}

/** The note as published: the words, then the images' links and the quoted post in order. */
export function withAttachments(text: string, urls: string[], quote: AttachedQuote | null): string {
  const images = urls.join("\n");
  const blocks = quote?.first ? [quote.ref, images] : [images, quote?.ref ?? ""];
  return [text, ...blocks].filter(Boolean).join("\n\n");
}

export type QuotePart = { type: "text"; text: string } | { type: "quote"; ref: string };

/** Splits text at the posts it quotes, dropping the line breaks around each. */
export function splitQuotes(text: string): QuotePart[] {
  const parts: QuotePart[] = [];
  text.split(new RegExp(`(nostr:(?:nevent|note|naddr)1[02-9ac-hj-np-z]+)`)).forEach((piece, i) => {
    const ref = i % 2 ? normalRef(piece) : null;
    const prev = parts[parts.length - 1];
    if (ref) {
      if (prev?.type === "text") prev.text = prev.text.replace(/[ \t]*\n\s*$/, "");
      parts.push({ type: "quote", ref });
    } else if (prev?.type === "text") prev.text += piece;
    else parts.push({ type: "text", text: prev ? piece.replace(/^[ \t]*\n\s*/, "") : piece });
  });
  return parts.filter((p) => p.type === "quote" || p.text !== "");
}
