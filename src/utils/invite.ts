/**
 * Invite links: `wordswithzaps.top/with/<who>`, where who is a name from the
 * site's nostr.json or an npub. Whoever opens one starts a game with that
 * player, so the inviter needs nothing from a friend who isn't on Nostr yet.
 *
 * Also used by the link previews in api/, so it can't import app code.
 */
import { decode, npubEncode } from "nostr-tools/nip19";

const INVITE_PATH_RE = /^\/with\/([^/]+)\/?$/;

/** Whether a path is an invite link, even a broken one. */
export function isInvitePath(pathname: string): boolean {
  return pathname === "/with" || pathname.startsWith("/with/");
}

/** Whether a path is the page for making an invite: `/with`, naming nobody. */
export function isNewInvitePath(pathname: string): boolean {
  return /^\/with\/?$/.test(pathname);
}

/** Who an invite link names, as written in it, or null. */
export function inviterInUrl(url: URL): string | null {
  const who = url.pathname.match(INVITE_PATH_RE)?.[1];
  if (!who) return null;
  try {
    return decodeURIComponent(who).trim() || null;
  } catch {
    return null;
  }
}

/** The key an npub stands for, or null for anything else. */
export function keyOfNpub(who: string): string | null {
  try {
    const decoded = decode(who.toLowerCase());
    return decoded.type === "npub" ? decoded.data : null;
  } catch {
    return null;
  }
}

/** The key a nostr.json gives a name, in any capitals. */
export function keyOfName(file: unknown, who: string): string | null {
  const names = (file as { names?: unknown } | null)?.names;
  if (!names || typeof names !== "object") return null;
  const key = Object.entries(names).find(
    ([name]) => name.toLowerCase() === who.toLowerCase(),
  )?.[1];
  return typeof key === "string" && /^[0-9a-f]{64}$/i.test(key) ? key.toLowerCase() : null;
}

/** The end of a player's invite link: their name on this site, or their npub. */
export function inviteCodeFor(pubkey: string, handle: string | null): string {
  return handle ? handle.slice(0, handle.lastIndexOf("@")) : npubEncode(pubkey);
}
