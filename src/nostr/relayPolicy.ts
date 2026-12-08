import type { Nip65RelayEntry } from "../types/nostr";
import { isAllowedRelayUrl } from "../utils/secureUrl";

/**
 * Curated pool of open, free relays a brand-new key can write to, offered when
 * an account publishes its first NIP-65 (kind:10002) relay list.
 *
 * Modeled on Sidecar's `relay-policy.js`:
 * - Spreads new accounts across healthy relays instead of piling every new user
 *   onto the same 2-3 largest relays on the network.
 * - Deterministic per pubkey (FNV-1a + xorshift32) so onboarding and the
 *   Relays modal always propose the same starter relays for a given account.
 * - Large relays remain selectable in the pool, just never pre-ticked by default.
 */
export const STARTER_RELAYS = [
  "wss://relay.btcforplebs.com",
  "wss://nostr.data.haus",
  "wss://relay.snort.social",
  "wss://relay.nostr.net",
  "wss://relay.primal.net",
  "wss://relay.ditto.pub",
  "wss://relay.damus.io",
  "wss://nostr.bitcoiner.social",
  "wss://relay.coinos.io",
] as const;

/**
 * Next N relays after STARTER_RELAYS[0] form the "reach" tier: well-indexed
 * non-mega relays so a new account's events are reliably discoverable.
 */
export const STARTER_REACH = 3;

/**
 * Largest relays in the starter pool: available for users to opt into,
 * but never pre-ticked automatically for new accounts.
 */
export const STARTER_LARGE: readonly string[] = [
  "wss://relay.primal.net",
  "wss://relay.ditto.pub",
  "wss://relay.damus.io",
];

/** NIP-65 recommends keeping 2–4 relays in a user's relay list. */
export const STARTER_MIN = 2;
export const STARTER_PICK = 3;
export const STARTER_MAX = 4;

/**
 * Normalize a relay URL: trim, lowercase ONLY the scheme and host, and strip
 * trailing slashes. Paths and query strings are case-sensitive (e.g. auth
 * tokens or inbox paths) and are preserved exactly as the user entered them.
 */
export function normalizeStarterRelayUrl(url: string): string {
  const trimmed = String(url || "").trim();
  const match = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)(.*)$/i.exec(trimmed);
  if (!match) {
    return trimmed.replace(/\/+$/, "");
  }
  const [, scheme, authority, rest] = match;
  return (scheme.toLowerCase() + authority.toLowerCase() + rest).replace(
    /\/+$/,
    "",
  );
}

/**
 * Validate whether a normalized URL is a relay the app may connect to: a
 * syntactically valid wss:// URL on a public host (local relays in dev only).
 */
export function isValidRelayUrl(url: string): boolean {
  const normalized = normalizeStarterRelayUrl(url);
  if (!isAllowedRelayUrl(normalized)) {
    return false;
  }
  try {
    const parsed = new URL(normalized);
    return (
      (parsed.protocol === "wss:" || parsed.protocol === "ws:") &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

/**
 * Deterministically select STARTER_PICK (3) starter relays for a given hex pubkey.
 *
 * Selection rule (matching Sidecar's `starterRelaysFor`):
 * 1. Always includes `STARTER_RELAYS[0]` (`wss://relay.btcforplebs.com`).
 * 2. Draws 1 relay from the reach tier (`STARTER_RELAYS.slice(1, 1 + STARTER_REACH)`).
 * 3. Draws 1 more relay from remaining non-`STARTER_LARGE` relays.
 * 4. Returns selected URLs in pool order.
 */
export function starterRelaysFor(pubkey: string): string[] {
  const hex = String(pubkey || "")
    .toLowerCase()
    .replace(/[^0-9a-f]/g, "");

  // FNV-1a over the key, then xorshift32 stream (exact match with Sidecar)
  let x = 0x811c9dc5;
  for (let i = 0; i < hex.length; i++) {
    x ^= hex.charCodeAt(i);
    x = Math.imul(x, 0x01000193) >>> 0;
  }
  const next = (n: number): number => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x % n;
  };
  const draw = (from: readonly string[]): string => from[next(from.length)];

  const picked = new Set<string>(STARTER_RELAYS.slice(0, 1));
  const reach = STARTER_RELAYS.slice(1, 1 + STARTER_REACH);
  if (reach.length > 0 && picked.size < STARTER_PICK) {
    picked.add(draw(reach));
  }
  const open = (): string[] =>
    STARTER_RELAYS.filter(
      (u) => !picked.has(u) && !STARTER_LARGE.includes(u),
    );
  while (picked.size < STARTER_PICK && open().length > 0) {
    picked.add(draw(open()));
  }

  return STARTER_RELAYS.filter((u) => picked.has(u));
}

/**
 * Return the account's starter relays as read+write NIP-65 entries.
 */
export function starterRelayList(pubkey: string): Nip65RelayEntry[] {
  return starterRelaysFor(pubkey).map((url) => ({
    url,
    read: true,
    write: true,
  }));
}

/**
 * Return the full starter pool ordered with this account's pre-picked relays
 * at the top, followed by the remaining pool in fixed pool order.
 * Keeping order derived from the initial pick ensures rows never jump when toggled.
 */
export function starterPoolOrderedFor(pubkey: string): string[] {
  const picked = starterRelaysFor(pubkey);
  const pickedSet = new Set(picked);
  return [...picked, ...STARTER_RELAYS.filter((u) => !pickedSet.has(u))];
}

/**
 * Build NIP-65 (kind:10002) `r` tags from relay entries.
 * - Both read and write => `["r", url]` (no marker, per NIP-65)
 * - Read only           => `["r", url, "read"]`
 * - Write only          => `["r", url, "write"]`
 * Deduplicates by normalized URL, merging read/write flags if repeated.
 */
export function buildNip65Tags(entries: Nip65RelayEntry[]): string[][] {
  const merged = new Map<string, { read: boolean; write: boolean }>();

  for (const entry of entries) {
    if (!entry || (!entry.read && !entry.write)) continue;
    const url = normalizeStarterRelayUrl(entry.url);
    if (!isValidRelayUrl(url)) continue;

    const existing = merged.get(url);
    if (existing) {
      existing.read = existing.read || entry.read;
      existing.write = existing.write || entry.write;
    } else {
      merged.set(url, { read: Boolean(entry.read), write: Boolean(entry.write) });
    }
  }

  const tags: string[][] = [];
  for (const [url, flags] of merged.entries()) {
    if (flags.read && flags.write) {
      tags.push(["r", url]);
    } else if (flags.read) {
      tags.push(["r", url, "read"]);
    } else if (flags.write) {
      tags.push(["r", url, "write"]);
    }
  }

  return tags;
}

/**
 * Validate a proposed NIP-65 relay list before publishing.
 * Returns a human-readable error message, or null when valid.
 */
export function validateNip65Entries(
  entries: Nip65RelayEntry[],
  options: { min?: number; max?: number } = {},
): string | null {
  const { min = 1, max } = options;
  const tags = buildNip65Tags(entries);

  if (tags.length < min) {
    return min === 2
      ? "Keep at least two relays."
      : `Select at least ${min} relay${min === 1 ? "" : "s"}.`;
  }

  if (max !== undefined && tags.length > max) {
    return `Choose at most ${max} relays.`;
  }

  const hasRead = tags.some((t) => !t[2] || t[2] === "read");
  const hasWrite = tags.some((t) => !t[2] || t[2] === "write");

  if (!hasWrite) {
    return "At least one write relay is required.";
  }
  if (!hasRead) {
    return "At least one read relay is required.";
  }

  return null;
}
