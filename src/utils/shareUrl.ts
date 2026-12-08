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
