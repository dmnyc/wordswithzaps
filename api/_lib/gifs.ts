/**
 * GIF search against gifs.nostr.build, for the game thread's GIF picker. The
 * service needs this app's key, which stays here: a key in the page's code
 * would be public.
 */
const GIFS_API = "https://gifs.nostr.build/api/v1/search";
const QUERY_MAX = 100;
const PAGE_SIZE = 24;
/** The service lists at most 200 GIFs for a search. */
const OFFSET_MAX = 199;
const TIMEOUT_MS = 8000;

/** Uncached searches allowed per visitor, per server instance. */
export const SEARCHES_PER_MINUTE = 40;
const MINUTE_MS = 60_000;
const recent = new Map<string, { since: number; count: number }>();

function overLimit(visitor: string, now: number): boolean {
  const seen = recent.get(visitor);
  if (!seen || now - seen.since >= MINUTE_MS) {
    // Old visitors are dropped here, so the map can't grow without end.
    for (const [key, { since }] of recent) if (now - since >= MINUTE_MS) recent.delete(key);
    recent.set(visitor, { since: now, count: 1 });
    return false;
  }
  seen.count += 1;
  return seen.count > SEARCHES_PER_MINUTE;
}

function json(status: number, body: string, cache = "no-store"): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": cache },
  });
}

const failed = (status: number, error: string) => json(status, JSON.stringify({ error }));

export async function searchGifs(request: Request, key: string | undefined): Promise<Response> {
  // Browsers say where a request comes from: other sites can't spend our key.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return failed(403, "Not allowed");
  if (!key) return failed(503, "GIF search is not set up");

  const params = new URL(request.url).searchParams;
  const q = (params.get("q") ?? "").trim().slice(0, QUERY_MAX);
  if (!q) return failed(400, "Missing search");
  const offset = Math.min(Math.max(Math.floor(Number(params.get("offset"))) || 0, 0), OFFSET_MAX);

  const visitor =
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ??
    "unknown";
  if (overLimit(visitor, Date.now())) return failed(429, "Too many searches");

  const search = new URLSearchParams({
    q,
    limit: String(PAGE_SIZE),
    offset: String(offset),
    safe: "1",
  });
  try {
    const res = await fetch(`${GIFS_API}?${search}`, {
      headers: { Accept: "application/json", Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.text();
    if (!res.ok) return failed(res.status, "GIF search failed");
    return json(200, body, "public, max-age=60, s-maxage=300");
  } catch {
    return failed(502, "GIF search is unavailable");
  }
}
