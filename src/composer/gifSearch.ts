/**
 * GIFs from nostr.build's library, searched through /api/gifs. Every result
 * is already on nostr.build, so a picked GIF is linked, never uploaded.
 */
import type { LinkedImage } from "./imageLinks";

export type Gif = LinkedImage & {
  /** A small animated copy, when there is one: enough for a profile picture. */
  small?: string;
};

export interface GifPage {
  gifs: Gif[];
  /** Where the next page starts; null at the end. */
  next: number | null;
}

/** The service refuses to start a page past this. */
const LAST_OFFSET = 199;
const MIMES: Record<string, string> = { gif: "image/gif", webp: "image/webp" };
const TOPICS = ["gg", "wow", "zap", "nice", "bitcoin", "gm"];

const isHttps = (u: unknown): u is string => typeof u === "string" && /^https:\/\/\S+$/.test(u);

/** One result, or null when it can't be shown and posted as it is. */
export function gifFromItem(item: unknown): Gif | null {
  const it = (item ?? {}) as Record<string, unknown>;
  const mime = MIMES[String(it.format)];
  const previews = it.previews as
    | Record<string, { animated?: unknown; still?: unknown } | undefined>
    | undefined;
  const small = previews?.w240 ?? previews?.medium;
  const preview = [small?.animated, small?.still].find(isHttps);
  const width = Number(it.width);
  const height = Number(it.height);
  if (!mime || !isHttps(it.url) || !preview || !(width > 0) || !(height > 0)) return null;
  const title = typeof it.title === "string" ? it.title.trim() : "";
  return {
    url: it.url,
    preview,
    width,
    height,
    name: title || "GIF",
    alt: title,
    mime,
    ...(isHttps(small?.animated) && { small: small.animated }),
  };
}

export function parseGifPage(body: unknown): GifPage {
  const { items, offset, count } = (body ?? {}) as Record<string, unknown>;
  const list = Array.isArray(items) ? items : [];
  // Counts every item sent, shown or not, or the next page repeats some.
  const next = (Number(offset) || 0) + list.length;
  return {
    gifs: list.map(gifFromItem).filter((g): g is Gif => g !== null),
    next: list.length > 0 && next < (Number(count) || 0) && next <= LAST_OFFSET ? next : null,
  };
}

/** Searches to offer: the game's latest words first, then general ones. */
export function gifChips(words: string[]): string[] {
  const all = [...words, ...TOPICS].map((w) => w.trim().toLowerCase()).filter(Boolean);
  return [...new Set(all)];
}

function errorText(status: number): string {
  if (status === 429) return "Too many searches. Try again in a minute.";
  if (status === 401 || status === 403 || status === 503) {
    return "GIF search isn't available right now.";
  }
  return "Couldn't load GIFs. Try again.";
}

export async function searchGifs(
  query: string,
  offset: number,
  signal: AbortSignal,
): Promise<GifPage> {
  const params = new URLSearchParams({ q: query.toLowerCase(), offset: String(offset) });
  let status = 0;
  try {
    const res = await fetch(`/api/gifs?${params}`, {
      signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (res.ok) return parseGifPage(await res.json());
    status = res.status;
  } catch (err) {
    if (signal.aborted) throw err;
  }
  throw new Error(errorText(status));
}
