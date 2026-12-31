/**
 * Link previews for game links (`/g/<code>`, or `/?gameId=…` in older posts).
 *
 * Social sites and chat apps read Open Graph tags without running the app,
 * so every game link would otherwise show the default site image. Game
 * state itself is encrypted between the players, so the preview reuses the
 * newest card image a player already posted publicly in the game's thread.
 * Private games, with no public card, keep the default image.
 *
 * Everything here is pure so it can be tested without relays or a server.
 */

import { codeOfGame, gameOfUrl } from "../../src/utils/gameCode.js";

export const GAME_KIND = 30078;
export const GAME_D_TAG_PREFIX = "wordswithzaps_v1_";
export const SITE_ORIGIN = "https://wordswithzaps.top";

/** Relays games and game threads are published to (app defaults + starter pool). */
export const PREVIEW_RELAYS = [
  "wss://relay.damus.io",
  "wss://relay.primal.net",
  "wss://nos.lol",
  "wss://relay.snort.social",
  "wss://relay.nostr.net",
  "wss://relay.btcforplebs.com",
  "wss://nostr.data.haus",
  "wss://relay.ditto.pub",
  "wss://nostr.bitcoiner.social",
  "wss://relay.coinos.io",
];

/** Indexer relays for players' NIP-65 relay lists. */
export const PREVIEW_METADATA_RELAYS = [
  "wss://purplepag.es",
  "wss://indexer.coracle.social",
  "wss://user.kindpag.es",
];

export interface PreviewEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
}

export interface GamePreview {
  imageUrl: string;
  imageAlt?: string;
  width?: number;
  height?: number;
  description?: string;
}

const HEX_64_RE = /^[0-9a-f]{64}$/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)(\?.*)?$/i;

/**
 * Link-preview fetchers (social sites, chat apps, Nostr clients' link
 * unfurlers). Real browsers never match, so players are never slowed down.
 */
const PREVIEW_BOT_RE =
  /bot|crawl|spider|slurp|preview|facebookexternalhit|facebookcatalog|meta-externalagent|embedly|iframely|slack|discord|telegram|whatsapp|signal|skype|linkedin|pinterest|vkshare|tumblr|mastodon|pleroma|akkoma|misskey|bluesky|cardyb|nostr|damus|primal|amethyst|snort|coracle|yakihonne|flipboard|outbrain|quora|redditbot|applebot|google-inspectiontool|bingpreview|duckduck|yandex|baidu|ahrefs|semrush|curl|wget|python-requests|python-urllib|aiohttp|httpx|go-http-client|okhttp|node-fetch|undici|axios|java\//i;

export function isPreviewBot(userAgent: string | null | undefined): boolean {
  return !!userAgent && PREVIEW_BOT_RE.test(userAgent);
}

/**
 * Whether a request is for a link preview. Web clients and extensions fetch the
 * page with the reader's own browser, so it looks like a player's. But a browser
 * marks a page being opened as a "document", and one a script reads as "empty".
 */
export function wantsPreview(headers: Headers): boolean {
  return headers.get("sec-fetch-dest") === "empty" || isPreviewBot(headers.get("user-agent"));
}

/** The game a link opens, or null when there is none or it looks malformed. */
export function gameIdFromUrl(url: string | URL): string | null {
  try {
    return gameOfUrl(new URL(url));
  } catch {
    return null;
  }
}

/** The address a preview points at. */
export function gamePageUrl(gameId: string | null): string {
  const code = gameId && codeOfGame(gameId);
  if (code) return `${SITE_ORIGIN}/g/${code}`;
  return gameId ? `${SITE_ORIGIN}/?gameId=${gameId}` : `${SITE_ORIGIN}/`;
}

export function gameDTag(gameId: string): string {
  return `${GAME_D_TAG_PREFIX}${gameId}`;
}

/** Everyone in the game: authors of the game event plus its `p` tags. */
export function gamePlayers(gameEvents: PreviewEvent[]): string[] {
  const players = new Set<string>();
  for (const ev of gameEvents) {
    if (HEX_64_RE.test(ev.pubkey)) players.add(ev.pubkey.toLowerCase());
    for (const t of ev.tags) {
      if (t[0] === "p" && t[1] && HEX_64_RE.test(t[1])) players.add(t[1].toLowerCase());
    }
  }
  return [...players];
}

/** Addresses (`a` tags) thread posts use to point at the game. */
export function gameAddresses(gameEvents: PreviewEvent[], gameId: string): string[] {
  const d = gameDTag(gameId);
  return [...new Set(gameEvents.map((ev) => `${GAME_KIND}:${ev.pubkey}:${d}`))];
}

/** Write relays from NIP-65 relay lists, newest list per author, capped. */
export function writeRelaysFrom(relayLists: PreviewEvent[], max = 8): string[] {
  const newest = new Map<string, PreviewEvent>();
  for (const ev of relayLists) {
    const prev = newest.get(ev.pubkey);
    if (!prev || ev.created_at > prev.created_at) newest.set(ev.pubkey, ev);
  }
  const relays = new Set<string>();
  for (const ev of newest.values()) {
    for (const t of ev.tags) {
      if (t[0] !== "r" || !t[1]) continue;
      if (t[2] && t[2] !== "write") continue;
      const url = t[1].trim().replace(/\/+$/, "");
      if (/^wss:\/\/[^\s/]+/i.test(url) && !/localhost|127\.0\.0\.1|\.onion/i.test(url)) {
        relays.add(url);
      }
    }
  }
  return [...relays].slice(0, max);
}

function imetaFields(tag: string[]): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const part of tag.slice(1)) {
    const space = part.indexOf(" ");
    if (space > 0) fields[part.slice(0, space)] = part.slice(space + 1).trim();
  }
  return fields;
}

function isHttpsUrl(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

function imageOf(ev: PreviewEvent): Omit<GamePreview, "description"> | null {
  for (const t of ev.tags) {
    if (t[0] !== "imeta") continue;
    const f = imetaFields(t);
    if (!f.url || !isHttpsUrl(f.url)) continue;
    if (f.m && !f.m.startsWith("image/")) continue;
    if (!f.m && !IMAGE_EXT_RE.test(f.url)) continue;
    const [w, h] = (f.dim || "").split("x").map((n) => parseInt(n, 10));
    return {
      imageUrl: f.url,
      imageAlt: f.alt || undefined,
      width: w > 0 ? w : undefined,
      height: h > 0 ? h : undefined,
    };
  }
  const inline = ev.content.match(/https:\/\/\S+/g)?.find((u) => IMAGE_EXT_RE.test(u));
  return inline ? { imageUrl: inline } : null;
}

/** Note text as a one-line preview description: no links, mentions or extra space. */
export function previewDescription(content: string, max = 200): string {
  const text = content
    .replace(/nostr:(npub|nprofile|note|nevent|naddr)1[0-9a-z]+/gi, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?])/g, "$1")
    .replace(/,+([.!?])/g, "$1")
    .trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/**
 * The newest thread post by one of the game's players that carries an image.
 * Posts by anyone else are ignored, so a stranger's reply can't take over
 * the game's preview.
 */
export function pickGamePreview(notes: PreviewEvent[], players: string[]): GamePreview | null {
  const allowed = new Set(players.map((p) => p.toLowerCase()));
  const sorted = [...notes]
    .filter((ev) => (ev.kind === 1 || ev.kind === 1111) && allowed.has(ev.pubkey.toLowerCase()))
    .sort((a, b) => b.created_at - a.created_at);
  for (const ev of sorted) {
    const image = imageOf(ev);
    if (!image) continue;
    const description = previewDescription(ev.content);
    return { ...image, description: description || undefined };
  }
  return null;
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function setMeta(html: string, attr: "property" | "name", key: string, value: string): string {
  const tag = `<meta ${attr}="${key}" content="${escapeAttr(value)}" />`;
  const re = new RegExp(`<meta\\s+${attr}="${key.replace(/[.:]/g, "\\$&")}"[^>]*>`, "i");
  // Functions, so a "$" in someone's text is just a "$".
  if (re.test(html)) return html.replace(re, () => tag);
  return html.replace(/<\/head>/i, () => `    ${tag}\n    </head>`);
}

/** Swap the default social tags in index.html for the game's card. */
export function injectGamePreview(html: string, preview: GamePreview, pageUrl: string): string {
  let out = html;
  out = setMeta(out, "property", "og:url", pageUrl);
  out = setMeta(out, "property", "og:image", preview.imageUrl);
  out = setMeta(out, "name", "twitter:image", preview.imageUrl);
  if (preview.width && preview.height) {
    out = setMeta(out, "property", "og:image:width", String(preview.width));
    out = setMeta(out, "property", "og:image:height", String(preview.height));
  }
  if (preview.imageAlt) {
    out = setMeta(out, "property", "og:image:alt", preview.imageAlt);
    out = setMeta(out, "name", "twitter:image:alt", preview.imageAlt);
  }
  if (preview.description) {
    out = setMeta(out, "property", "og:description", preview.description);
    out = setMeta(out, "name", "twitter:description", preview.description);
  }
  return out;
}

/** The name in the newest of an inviter's profiles, on one line, or null. */
export function inviterName(profiles: PreviewEvent[], pubkey: string): string | null {
  const newest = profiles
    .filter((ev) => ev.kind === 0 && ev.pubkey.toLowerCase() === pubkey)
    .sort((a, b) => b.created_at - a.created_at)[0];
  if (!newest) return null;
  try {
    const { display_name, displayName, name } = JSON.parse(newest.content) as Record<string, unknown>;
    const found = [display_name, displayName, name].find(
      (n): n is string => typeof n === "string" && n.trim() !== "",
    );
    return found ? previewDescription(found, 50) || null : null;
  } catch {
    return null;
  }
}

/** The words and picture of an invite page's preview. */
function setInviteTags(
  html: string,
  pageUrl: string,
  who: string,
  title: string,
  description: string,
): string {
  const image = `${SITE_ORIGIN}/api/invite-image?with=${encodeURIComponent(who)}`;
  let out = setMeta(html, "property", "og:url", pageUrl);
  out = setMeta(out, "property", "og:title", title);
  out = setMeta(out, "name", "twitter:title", title);
  out = setMeta(out, "property", "og:description", description);
  out = setMeta(out, "name", "twitter:description", description);
  out = setMeta(out, "property", "og:image", image);
  out = setMeta(out, "name", "twitter:image", image);
  out = setMeta(out, "property", "og:image:width", "1200");
  out = setMeta(out, "property", "og:image:height", "630");
  out = setMeta(out, "property", "og:image:alt", title);
  return setMeta(out, "name", "twitter:image:alt", title);
}

/** Swap the default social tags in index.html for an invitation from `name`. */
export function injectInvitePreview(
  html: string,
  name: string,
  pageUrl: string,
  who: string,
): string {
  const title = `${name} invited you to play Words With Zaps`;
  const description = `Start a game with ${name}. No Nostr account needed.`;
  return setInviteTags(html, pageUrl, who, title, description);
}

/** The same for `/with`, where someone signs in to invite a friend. */
export function injectNewInvitePreview(html: string, pageUrl: string): string {
  const title = "Share Words With Zaps with a friend";
  return setInviteTags(html, pageUrl, "", title, "Sign in and get your own invite link.");
}

/** Bare page for when index.html can't be loaded; previewers only need the tags. */
export function fallbackHtml(pageUrl: string): string {
  const url = escapeAttr(pageUrl);
  return `<!doctype html>
<html lang="en">
    <head>
        <meta charset="UTF-8" />
        <title>Words With Zaps</title>
        <meta property="og:type" content="website" />
        <meta property="og:title" content="Words With Zaps" />
        <meta property="og:description" content="A word game with Bitcoin Lightning zaps on Nostr" />
        <meta property="og:image" content="${SITE_ORIGIN}/assets/wwz_social_image.png?v=2" />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content="Words With Zaps" />
        <meta name="twitter:image" content="${SITE_ORIGIN}/assets/wwz_social_image.png?v=2" />
    </head>
    <body><a href="${url}">Open this game in Words With Zaps</a></body>
</html>
`;
}
