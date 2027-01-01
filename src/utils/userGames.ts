import { HINT_WORD } from "../engine/hint";
import { nip19 } from "nostr-tools";
import type { GameSummary } from "../nostr/games";
import type { NostrProfile } from "../types/nostr";
import { isIdleGame } from "./gameDecay";

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function isGameEnded(game: GameSummary): boolean {
  return (
    game.status === "completed" ||
    game.status === "abandoned" ||
    game.status === "deleted"
  );
}

/**
 * A rematch either player already started: an active game between the same two
 * people, touched since the finished one ended, with at most one turn played.
 * Asking again opens it instead of starting a second one.
 */
export function findStartedRematch(
  games: GameSummary[],
  finishedGameId: string,
  opponentPubkey: string,
): GameSummary | undefined {
  const endedAt = normalizeTimestampSeconds(
    games.find((game) => game.gameId === finishedGameId)?.updatedAt,
  );
  return games.find(
    (game) =>
      game.gameId !== finishedGameId &&
      !isGameEnded(game) &&
      (game.opponentPubkey === opponentPubkey || game.players.includes(opponentPubkey)) &&
      game.turnIndex !== undefined &&
      game.turnIndex <= 1 &&
      normalizeTimestampSeconds(game.updatedAt) >= endedAt,
  );
}

/** The newest unfinished game with this player, if there is one. */
export function findOpenGameWith(
  games: GameSummary[],
  opponentPubkey: string,
): GameSummary | undefined {
  return games
    .filter(
      (game) =>
        !isGameEnded(game) &&
        (game.opponentPubkey === opponentPubkey || game.players.includes(opponentPubkey)),
    )
    .sort(
      (a, b) =>
        normalizeTimestampSeconds(b.updatedAt) - normalizeTimestampSeconds(a.updatedAt),
    )[0];
}

export interface GameScorePreview {
  myScore: number;
  opponentScore: number;
  isEnded: boolean;
  isMyTurn: boolean;
  opponentPubkey?: string;
  opponentName?: string;
}

/**
 * Extract the player-oriented score preview for a game summary.
 * Returns null if the current user is not a participant or scores aren't known yet.
 */
export function getGameScorePreview(
  game: GameSummary,
  myPubkey: string | null | undefined,
): GameScorePreview | null {
  if (
    !myPubkey ||
    typeof game.p1Score !== "number" ||
    typeof game.p2Score !== "number"
  ) {
    return null;
  }
  const me = myPubkey.toLowerCase();
  const p1 = (game.playerOne || game.creatorPubkey || "").toLowerCase();
  const p2 = (game.playerTwo || "").toLowerCase();
  const isParticipant =
    p1 === me ||
    p2 === me ||
    game.players.some((p) => p.toLowerCase() === me);
  if (!isParticipant) return null;

  let isPlayerOne: boolean;
  if (p1) {
    isPlayerOne = p1 === me;
  } else if (p2) {
    isPlayerOne = p2 !== me;
  } else {
    return null;
  }

  const ended = isGameEnded(game);
  const opponentPubkey =
    game.opponentPubkey ||
    (isPlayerOne ? game.playerTwo : game.playerOne || game.creatorPubkey) ||
    game.players.find((p) => p.toLowerCase() !== me) ||
    undefined;

  return {
    myScore: isPlayerOne ? game.p1Score : game.p2Score,
    opponentScore: isPlayerOne ? game.p2Score : game.p1Score,
    isEnded: ended,
    isMyTurn: !ended && game.activePlayer?.toLowerCase() === me,
    opponentPubkey,
  };
}

/**
 * Normalize a timestamp that may be in Unix seconds or milliseconds to Unix seconds.
 */
export function normalizeTimestampSeconds(timestamp: number | undefined): number {
  if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) return 0;
  return timestamp > 1e12 ? Math.floor(timestamp / 1000) : Math.floor(timestamp);
}

function formatShortDate(timestampSec: number, nowSec: number): string {
  const date = new Date(timestampSec * 1000);
  const nowDate = new Date(nowSec * 1000);
  const base = `${SHORT_MONTHS[date.getMonth()]} ${date.getDate()}`;
  return date.getFullYear() === nowDate.getFullYear()
    ? base
    : `${base}, ${date.getFullYear()}`;
}

function formatRelativeTime(timestampSec: number, nowSec: number): string {
  const diff = Math.max(0, nowSec - timestampSec);
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 30 * 86400) return `${Math.floor(diff / 86400)}d ago`;
  return formatShortDate(timestampSec, nowSec);
}

export interface LobbyGameMeta {
  moveText: string | null;
  timeText: string | null;
}

/**
 * Format the secondary line for a lobby game card:
 * - Active games: last move ("You played QUARTZ (+42)", "Passed", "New game") + relative time
 * - Ended games: outcome ("Won", "Lost", "Tied", "Resigned", "Abandoned") + short date
 */
export function formatLobbyGameMeta(
  game: GameSummary,
  myPubkey: string | null | undefined,
  nowSec: number = Math.floor(Date.now() / 1000),
): LobbyGameMeta {
  const updatedAt = normalizeTimestampSeconds(game.updatedAt);
  const me = myPubkey?.toLowerCase() ?? "";

  if (isGameEnded(game)) {
    const timeText = updatedAt ? formatShortDate(updatedAt, nowSec) : null;
    const winner = game.winner?.toLowerCase();
    const deletedBy = game.deletedBy?.toLowerCase();

    if (game.status === "completed") {
      if (winner && me) {
        return { moveText: winner === me ? "Won" : "Lost", timeText };
      }
      if (
        me &&
        game.p1Score !== undefined &&
        game.p2Score !== undefined &&
        (game.playerOne || game.creatorPubkey)
      ) {
        const p1 = (game.playerOne || game.creatorPubkey || "").toLowerCase();
        const myScore = p1 === me ? game.p1Score : game.p2Score;
        const oppScore = p1 === me ? game.p2Score : game.p1Score;
        if (myScore > oppScore) return { moveText: "Won", timeText };
        if (myScore < oppScore) return { moveText: "Lost", timeText };
        return { moveText: "Tied", timeText };
      }
      return { moveText: "Finished", timeText };
    }

    if (winner && me && winner === me) {
      return { moveText: "Won (forfeit)", timeText };
    }
    if (deletedBy && me && deletedBy === me) {
      return { moveText: "Resigned", timeText };
    }
    return { moveText: "Abandoned", timeText };
  }

  const timeText = updatedAt ? formatRelativeTime(updatedAt, nowSec) : null;

  if (game.lastMoveWord === null || game.turnIndex === 0) {
    return { moveText: "New game", timeText };
  }

  if (typeof game.lastMoveWord === "string" && game.lastMoveWord.trim()) {
    const raw = game.lastMoveWord.trim();
    const isMe = Boolean(
      me && game.lastMovePlayer && game.lastMovePlayer.toLowerCase() === me,
    );

    if (raw === "(PASS)") {
      return { moveText: isMe ? "You passed" : "Passed", timeText };
    }

    if (raw === HINT_WORD) {
      return { moveText: isMe ? "You asked for a hint" : "Asked for a hint", timeText };
    }

    const exchangeMatch = /^\(EXCHANGE(?:\s+(\d+))?\)$/i.exec(raw);
    if (exchangeMatch) {
      const count = exchangeMatch[1];
      const action = count ? `swapped ${count}` : "swapped";
      return {
        moveText: isMe ? `You ${action}` : `${action[0].toUpperCase()}${action.slice(1)}`,
        timeText,
      };
    }

    const primaryWord = raw.split(",")[0].trim().toUpperCase();
    const points =
      typeof game.lastMoveScore === "number" && game.lastMoveScore > 0
        ? ` (+${game.lastMoveScore})`
        : "";
    return {
      moveText: `${isMe ? "You played" : "Played"} ${primaryWord}${points}`,
      timeText,
    };
  }

  return { moveText: null, timeText };
}

/**
 * Other active, non-idle games where it's the user's turn, longest wait first.
 * Leaves out the open game, so the "All games" badge only counts turns
 * waiting elsewhere.
 */
export function otherGamesWaitingOnMe(
  games: GameSummary[],
  myPubkey: string | null | undefined,
  currentGameId?: string | null,
  now?: number,
): GameSummary[] {
  if (!myPubkey) return [];
  const me = myPubkey.toLowerCase();
  return games
    .filter(
      (game) =>
        !(currentGameId && game.gameId === currentGameId) &&
        !isGameEnded(game) &&
        !isIdleGame(game.updatedAt, now) &&
        game.activePlayer?.toLowerCase() === me,
    )
    .sort(
      (a, b) =>
        normalizeTimestampSeconds(a.updatedAt) - normalizeTimestampSeconds(b.updatedAt),
    );
}

/** Count unfinished, non-idle games besides the one that's open. */
export function countOtherOpenGames(
  games: GameSummary[],
  currentGameId?: string | null,
  now?: number,
): number {
  return games.filter(
    (game) =>
      !(currentGameId && game.gameId === currentGameId) &&
      !isGameEnded(game) &&
      !isIdleGame(game.updatedAt, now),
  ).length;
}

/**
 * Filter a list of games locally by opponent name / NIP-05 / npub / pubkey,
 * last move word, or game ID.
 */
export function filterLobbyGames(
  games: GameSummary[],
  query: string,
  profiles: Record<string, NostrProfile | null>,
  myPubkey?: string | null,
): GameSummary[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return games;

  return games.filter((game) => {
    const opponentPubkey =
      game.opponentPubkey ||
      game.players.find((p) => p !== myPubkey) ||
      "";
    const profile = opponentPubkey ? profiles[opponentPubkey] : null;

    if (profile?.displayName?.toLowerCase().includes(needle)) return true;
    if (profile?.name?.toLowerCase().includes(needle)) return true;
    if (profile?.nip05?.toLowerCase().includes(needle)) return true;
    if (opponentPubkey && opponentPubkey.toLowerCase().includes(needle)) {
      return true;
    }

    if (opponentPubkey) {
      try {
        const npub = nip19.npubEncode(opponentPubkey).toLowerCase();
        if (npub.includes(needle)) return true;
      } catch {
        // Ignore invalid hex pubkeys
      }
    }

    if (
      typeof game.lastMoveWord === "string" &&
      game.lastMoveWord.toLowerCase().includes(needle)
    ) {
      return true;
    }

    const shortId = `#${game.gameId.slice(0, 4).toLowerCase()}`;
    if (shortId.includes(needle)) return true;
    if (game.gameId.toLowerCase().includes(needle)) return true;

    return false;
  });
}
