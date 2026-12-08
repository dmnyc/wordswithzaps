/** The public address every shared link should point to. */
export const PUBLIC_APP_ORIGIN = "https://wordswithzaps.top";

const PUBLIC_HOSTS = new Set(["wordswithzaps.top", "www.wordswithzaps.top"]);

/**
 * Origin for links that leave the app (notes, DMs, copied links). Only the
 * production site keeps its own origin; localhost, LAN addresses, and Vercel
 * previews all share the public address so they never leak into a post.
 */
export function getShareOrigin(
  loc: Pick<Location, "hostname" | "origin"> | undefined = typeof window !==
  "undefined"
    ? window.location
    : undefined,
): string {
  if (loc && PUBLIC_HOSTS.has(loc.hostname.toLowerCase())) return loc.origin;
  return PUBLIC_APP_ORIGIN;
}

/** Public app link, optionally with query params (empty values are skipped). */
export function buildShareLink(
  params: Record<string, string | null | undefined> = {},
  loc?: Pick<Location, "hostname" | "origin">,
): string {
  const url = new URL("/", loc ? getShareOrigin(loc) : getShareOrigin());
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

/** The game a Words With Zaps link opens (`?gameId=`), or null for any other link. */
export function gameIdOfLink(url: string): string | null {
  try {
    const u = new URL(url);
    if (!PUBLIC_HOSTS.has(u.hostname.toLowerCase())) return null;
    const gameId = u.searchParams.get("gameId");
    return gameId && /^[0-9a-f-]{8,64}$/i.test(gameId) ? gameId : null;
  } catch {
    return null;
  }
}

/**
 * A link as people read it: the site without "www.", then as much of the
 * path and query as fits, ending in "…" when cut. The full address stays in
 * the link itself.
 */
export function shortLinkLabel(url: string, max = 36): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./i, "");
    const rest = `${u.pathname === "/" ? "" : u.pathname}${u.search}${u.hash}`;
    const full = host + rest;
    return full.length <= max ? full : `${full.slice(0, Math.max(host.length, max - 1))}…`;
  } catch {
    return url.length <= max ? url : `${url.slice(0, max - 1)}…`;
  }
}
