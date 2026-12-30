import { codeOfGame, gameOfUrl, isGamePath } from "./gameCode";
import { inviteCodeFor, isInvitePath } from "./invite";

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

/** The public link to a game, as short as it gets. */
export function buildGameLink(gameId: string): string {
  const code = codeOfGame(gameId);
  return code ? `${PUBLIC_APP_ORIGIN}/g/${code}` : buildShareLink({ gameId });
}

/** The link that starts a game with this player. */
export function buildInviteLink(pubkey: string, handle: string | null): string {
  return `${PUBLIC_APP_ORIGIN}/with/${inviteCodeFor(pubkey, handle)}`;
}

/**
 * The address bar for an open game, or for the lobby (null). Copying it gives
 * the short link. Other query params stay.
 */
export function addressFor(gameId: string | null, href: string): string {
  const url = new URL(href);
  url.searchParams.delete("gameId");
  url.searchParams.delete("p");
  const code = gameId && codeOfGame(gameId);
  if (code) url.pathname = `/g/${code}`;
  else if (isGamePath(url.pathname) || isInvitePath(url.pathname)) url.pathname = "/";
  if (gameId && !code) url.searchParams.set("gameId", gameId);
  return url.toString();
}

/** The game a Words With Zaps link opens, or null for any other link. */
export function gameIdOfLink(url: string): string | null {
  try {
    const u = new URL(url);
    if (!PUBLIC_HOSTS.has(u.hostname.toLowerCase())) return null;
    return gameOfUrl(u);
  } catch {
    return null;
  }
}

/** The path and query of a link to this site, or null for any other link. */
export function sitePathOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || !PUBLIC_HOSTS.has(u.host.toLowerCase())) return null;
    return u.pathname + u.search;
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
