/**
 * Shared User Games Store
 *
 * Keeps the logged-in player's game summaries cached and subscribed across
 * both Lobby and GameView so:
 *  - returning to the lobby is instant,
 *  - the in-game "All games" button can show a live count of other games
 *    waiting on your turn,
 *  - only one background relay subscription runs per session.
 */

import {
  normalizeRelayUrl,
  onUserRelaysLoaded,
  subscribeToEvents,
} from "../nostr/client";
import {
  fetchUserGames,
  loadCachedGames,
  saveCachedGames,
  type GameSummary,
} from "../nostr/games";
import type { GameStatus } from "../types/game";
import { GAME_KIND } from "../types/nostr";

export interface UserGamesSnapshot {
  games: GameSummary[];
  isLoading: boolean;
}

let _pubkey: string | null = null;
let _snapshot: UserGamesSnapshot = { games: [], isLoading: false };
let _isLoading = false;
let _reloadQueued = false;
/** Game events already acted on: two subscriptions can bring the same one. */
let _seenEvents = new Set<string>();
let _searchedRelays = new Set<string>();
let _refreshTimer: ReturnType<typeof setTimeout> | null = null;
let _pollInterval: ReturnType<typeof setInterval> | null = null;
let _baseSub: { unsubscribe: () => void } | null = null;
let _nip65Sub: { unsubscribe: () => void } | null = null;
let _unsubRelays: (() => void) | null = null;

const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      /* ignore */
    }
  });
}

function setSnapshot(partial: Partial<UserGamesSnapshot>): void {
  _snapshot = { ..._snapshot, ...partial };
  emit();
}

export function getUserGamesSnapshot(): UserGamesSnapshot {
  return _snapshot;
}

export function subscribeUserGames(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function refreshUserGames(pubkeyOverride?: string): Promise<void> {
  const pubkey = pubkeyOverride ?? _pubkey;
  if (!pubkey) return;

  if (_isLoading) {
    _reloadQueued = true;
    return;
  }

  _isLoading = true;
  setSnapshot({ isLoading: true });
  try {
    const cached = loadCachedGames(pubkey);
    const results = await fetchUserGames(pubkey, 200, cached, {
      onUpdate: (known) => {
        if (pubkey !== _pubkey) return;
        if (known.length > 0) {
          setSnapshot({ games: known });
        }
      },
      onRelays: (urls) => {
        if (pubkey !== _pubkey) return;
        _searchedRelays = new Set(urls.map(normalizeRelayUrl));
      },
    });
    if (pubkey !== _pubkey) return;
    setSnapshot({ games: results });
    saveCachedGames(pubkey, results);
  } catch (err) {
    console.error("[UserGamesStore] Failed to load games:", err);
  } finally {
    _isLoading = false;
    setSnapshot({ isLoading: false });
    if (_reloadQueued && _pubkey === pubkey) {
      _reloadQueued = false;
      void refreshUserGames(pubkey);
    }
  }
}

export function scheduleUserGamesRefresh(): void {
  if (!_pubkey) return;
  if (_isLoading) {
    // The refresh under way may have asked before this move arrived.
    _reloadQueued = true;
    return;
  }
  if (_refreshTimer) return;
  _refreshTimer = setTimeout(() => {
    _refreshTimer = null;
    void refreshUserGames();
  }, 500);
}

/**
 * Re-read localStorage cache immediately after a local mutation (e.g. abandon).
 */
export function syncUserGamesFromCache(pubkeyOverride?: string): void {
  const pubkey = pubkeyOverride ?? _pubkey;
  if (!pubkey) return;
  const cached = loadCachedGames(pubkey);
  setSnapshot({ games: cached });
}

/**
 * Patch a single game's turn/status/move summary in-memory and in cache when
 * GameView loads or publishes a newer state, so the "All games" badge and
 * lobby preview cards update immediately.
 */
export function patchUserGameState(update: {
  gameId: string;
  activePlayer: string;
  status: GameStatus;
  updatedAt?: number;
  p1Score?: number;
  p2Score?: number;
  lastMoveWord?: string | null;
  lastMoveScore?: number;
  lastMovePlayer?: string;
  winner?: string;
}): void {
  if (!_pubkey) return;
  const idx = _snapshot.games.findIndex((g) => g.gameId === update.gameId);
  if (idx === -1) return;

  const existing = _snapshot.games[idx];
  const nextUpdatedAt =
    update.updatedAt && update.updatedAt > existing.updatedAt
      ? update.updatedAt
      : existing.updatedAt;
  const nextP1Score = update.p1Score ?? existing.p1Score;
  const nextP2Score = update.p2Score ?? existing.p2Score;
  const nextLastMoveWord =
    update.lastMoveWord !== undefined
      ? update.lastMoveWord
      : existing.lastMoveWord;
  const nextLastMoveScore =
    update.lastMoveWord !== undefined
      ? update.lastMoveScore
      : existing.lastMoveScore;
  const nextLastMovePlayer =
    update.lastMoveWord !== undefined
      ? update.lastMovePlayer
      : existing.lastMovePlayer;
  const nextWinner = update.winner ?? existing.winner;

  if (
    existing.activePlayer === update.activePlayer &&
    existing.status === update.status &&
    existing.updatedAt === nextUpdatedAt &&
    existing.p1Score === nextP1Score &&
    existing.p2Score === nextP2Score &&
    existing.lastMoveWord === nextLastMoveWord &&
    existing.lastMoveScore === nextLastMoveScore &&
    existing.lastMovePlayer === nextLastMovePlayer &&
    existing.winner === nextWinner
  ) {
    return;
  }

  const nextGames = [..._snapshot.games];
  nextGames[idx] = {
    ...existing,
    activePlayer: update.activePlayer,
    status: update.status,
    updatedAt: nextUpdatedAt,
    p1Score: nextP1Score,
    p2Score: nextP2Score,
    lastMoveWord: nextLastMoveWord,
    lastMoveScore: nextLastMoveScore,
    lastMovePlayer: nextLastMovePlayer,
    winner: nextWinner,
  };
  setSnapshot({ games: nextGames });
  saveCachedGames(_pubkey, nextGames);
}

export function startUserGamesSync(pubkey: string): void {
  if (_pubkey === pubkey && _baseSub) return;

  stopUserGamesSync();
  _pubkey = pubkey;
  _searchedRelays = new Set();

  const cached = loadCachedGames(pubkey);
  setSnapshot({ games: cached, isLoading: false });

  const filter = {
    kinds: [GAME_KIND],
    "#p": [pubkey],
    since: Math.floor(Date.now() / 1000),
  };

  const onGameEvent = (event: { id: string }) => {
    if (_seenEvents.has(event.id)) return;
    _seenEvents.add(event.id);
    scheduleUserGamesRefresh();
  };
  _baseSub = subscribeToEvents(filter, onGameEvent);
  _unsubRelays = onUserRelaysLoaded((loadedPubkey, relays) => {
    if (loadedPubkey !== pubkey) return;
    _nip65Sub?.unsubscribe();
    _nip65Sub = subscribeToEvents(
      filter,
      onGameEvent,
      undefined,
      { relayUrls: relays },
    );
    if (relays.some((r) => !_searchedRelays.has(normalizeRelayUrl(r)))) {
      void refreshUserGames(pubkey);
    }
  });

  if (typeof window !== "undefined") {
    _pollInterval = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void refreshUserGames(pubkey);
    }, 180000);
  }

  void refreshUserGames(pubkey);
}

export function stopUserGamesSync(): void {
  _baseSub?.unsubscribe();
  _baseSub = null;
  _nip65Sub?.unsubscribe();
  _nip65Sub = null;
  _unsubRelays?.();
  _unsubRelays = null;
  if (_refreshTimer) {
    clearTimeout(_refreshTimer);
    _refreshTimer = null;
  }
  if (_pollInterval) {
    clearInterval(_pollInterval);
    _pollInterval = null;
  }
  _pubkey = null;
  _isLoading = false;
  _reloadQueued = false;
  _seenEvents = new Set();
  _searchedRelays = new Set();
  setSnapshot({ games: [], isLoading: false });
}
