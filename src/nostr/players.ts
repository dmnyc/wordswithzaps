/**
 * People to suggest as opponents: past opponents, then people who play.
 *
 * Games carry no tag of ours to search by, but posts made from the app do
 * (#WordsWithZaps and our client tag), so whoever posted a move lately is a
 * player. One request finds them all, and the answer is kept on this device
 * for a few hours.
 */
import { DEFAULT_RELAYS, type NostrProfile } from "../types/nostr";
import { fetchEvents } from "./client";
import { fetchProfileContents, slimProfile } from "./followProfiles";
import type { GameSummary } from "./games";
import { parseProfile } from "./profiles";
import { CLIENT_TAG, THREAD_KINDS } from "./threadReply";
import { isGameEnded, normalizeTimestampSeconds } from "../utils/userGames";

const STORAGE_KEY = "wwz_recent_players_v1";
const REFRESH_MS = 6 * 60 * 60 * 1000;
/** "Recent" is the last 60 days. */
const RECENT_SECONDS = 60 * 24 * 60 * 60;
const MAX_POSTS = 300;
const MAX_PLAYERS = 40;

export const MAX_SUGGESTIONS = 5;
/** Leaves room for someone new, however many people you've played. */
const MAX_PLAYED_FIRST = 3;

export type SuggestionReason = "played" | "follow" | "recent";

export const SUGGESTION_REASONS: Record<SuggestionReason, string> = {
  played: "Played before",
  follow: "You follow",
  recent: "Recent player",
};

export interface Suggestion {
  pubkey: string;
  reason: SuggestionReason;
}

/**
 * Who to suggest, best first: people you finished a game with, people you
 * follow who play, then other recent players. Never you, someone you muted,
 * or someone you have an open game with.
 */
export function pickSuggestions({
  me,
  games,
  follows,
  muted,
  players,
}: {
  me: string;
  games: GameSummary[];
  follows: ReadonlySet<string> | null;
  muted: ReadonlySet<string>;
  /** Recent players' pubkeys, in the order to offer them. */
  players: string[];
}): Suggestion[] {
  const skip = new Set([me, ...muted]);
  for (const g of games) if (!isGameEnded(g)) skip.add(g.opponentPubkey);

  const played = [...games]
    .filter((g) => g.status === "completed" && g.opponentPubkey && !skip.has(g.opponentPubkey))
    .sort((a, b) => normalizeTimestampSeconds(b.updatedAt) - normalizeTimestampSeconds(a.updatedAt))
    .map((g) => g.opponentPubkey);
  const past = [...new Set(played)];
  const others = players.filter((p) => !skip.has(p) && !past.includes(p));

  const as = (reason: SuggestionReason) => (pubkey: string): Suggestion => ({ pubkey, reason });
  return [
    ...past.slice(0, MAX_PLAYED_FIRST).map(as("played")),
    ...others.filter((p) => follows?.has(p)).map(as("follow")),
    ...others.filter((p) => !follows?.has(p)).map(as("recent")),
    ...past.slice(MAX_PLAYED_FIRST).map(as("played")),
  ].slice(0, MAX_SUGGESTIONS);
}

/** A new order, so the same few people don't get every invite. */
export function shuffled<T>(list: T[], random: () => number = Math.random): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

interface Stored {
  savedAt: number;
  players: NostrProfile[];
}

function readStored(): Stored | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Stored | null;
    return Array.isArray(parsed?.players) ? parsed : null;
  } catch {
    return null;
  }
}

/** Generated "play anonymously" accounts live in one browser and may never be back. */
export function isAnonymousProfile(content: string): boolean {
  try {
    return JSON.parse(content)?.wwz_anonymous === true;
  } catch {
    return false;
  }
}

async function fetchRecentPlayers(): Promise<NostrProfile[]> {
  const posts = await fetchEvents(
    {
      kinds: THREAD_KINDS,
      "#t": ["wordswithzaps"],
      since: Math.floor(Date.now() / 1000) - RECENT_SECONDS,
      limit: MAX_POSTS,
    },
    { relayUrls: DEFAULT_RELAYS, timeoutMs: 8000, waitForAllRelays: true, graceAfterFirstAnswerMs: 1500 },
  );
  const authors = new Set(
    posts
      .filter((e) => e.tags.some((t) => t[0] === CLIENT_TAG[0] && t[1] === CLIENT_TAG[1]))
      .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))
      .map((e) => e.pubkey),
  );
  const players: NostrProfile[] = [];
  for (const [pubkey, content] of await fetchProfileContents([...authors].slice(0, MAX_PLAYERS))) {
    const p = isAnonymousProfile(content) ? null : parseProfile(pubkey, content);
    if (p && (p.name || p.displayName)) players.push(slimProfile(p));
  }
  return players;
}

let held: { savedAt: number; players: NostrProfile[] } | null = null;
let loading: Promise<NostrProfile[]> | null = null;

/** Recent players with a name, in an order that changes each time they load. */
export function loadRecentPlayers(): Promise<NostrProfile[]> {
  if (!held) {
    const stored = readStored();
    if (stored) held = { savedAt: stored.savedAt, players: shuffled(stored.players) };
  }
  if (held && Date.now() - held.savedAt < REFRESH_MS) return Promise.resolve(held.players);
  loading ??= fetchRecentPlayers()
    .then((players) => {
      // No answer isn't "nobody plays": keep what we had and ask again next time.
      if (players.length === 0) return held?.players ?? [];
      held = { savedAt: Date.now(), players: shuffled(players) };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(held));
      } catch {
        // Storage full or blocked: it still works for this visit.
      }
      return held.players;
    })
    .catch(() => held?.players ?? [])
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** Test hook. */
export function forgetRecentPlayers(): void {
  held = null;
  loading = null;
}
