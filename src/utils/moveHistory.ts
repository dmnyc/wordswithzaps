import {
  BINGO_BONUS,
  BOARD_SIZE,
  BONUS_WORD_MULTIPLIER,
  LETTER_VALUES,
  RACK_SIZE,
  ZAP_BONUS_POINTS,
  getMultiplier,
  isBonusWord,
} from "../engine/constants";
import { HINT_WORD } from "../engine/hint";
import type { BoardTile, GameState, MoveHistory } from "../types/game";
import { bonusKind, type BonusKind } from "./moveCard";

export type MoveKind = "move" | "pass" | "exchange" | "hint";

export type MoveBonusType =
  | "bonus-bitcoin"
  | "bonus-nostr"
  | "zapathon"
  | "zap"
  | "dw"
  | "ql"
  | "dl";

export interface MoveBonusBadge {
  type: MoveBonusType;
  label: string;
  detail?: string;
}

export interface MoveWordItem {
  word: string;
  score?: number;
  isBonus: boolean;
  family?: BonusKind;
}

export interface MoveHistoryRow {
  turnNumber: number;
  player: string;
  kind: MoveKind;
  exchangeCount?: number;
  words: MoveWordItem[];
  score: number;
  bonuses: MoveBonusBadge[];
  coords: string[];
  timestamp?: number;
  /** Cumulative score for this player after this turn (when full history is intact). */
  playerTotalAfter?: number;
}

export interface PlayerHistorySummary {
  pubkey: string;
  turns: number;
  wordsPlayed: number;
  bonusWords: number;
  zapathons: number;
  bestWord?: { word: string; score: number };
}

export interface GameHistoryReport {
  rows: MoveHistoryRow[];
  isComplete: boolean;
  p1Summary: PlayerHistorySummary;
  p2Summary: PlayerHistorySummary;
  /** Non-zero end-of-game rack score adjustments on completed games. */
  endAdjustment?: {
    p1Delta: number;
    p2Delta: number;
  };
}

function parseCoord(coord: string): [number, number] | null {
  const parts = coord.split(",");
  if (parts.length !== 2) return null;
  const x = Number(parts[0]);
  const y = Number(parts[1]);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return null;
  return [x, y];
}

function parseMoveKind(entry: MoveHistory): {
  kind: MoveKind;
  exchangeCount?: number;
} {
  const trimmed = entry.word.trim();
  if (trimmed === "(PASS)") {
    return { kind: "pass" };
  }
  if (trimmed === HINT_WORD) {
    return { kind: "hint" };
  }
  const exMatch = /^\(EXCHANGE\s+(\d+)\)$/i.exec(trimmed);
  if (exMatch) {
    return { kind: "exchange", exchangeCount: Number(exMatch[1]) };
  }
  if (entry.coords.length === 0 && entry.score === 0 && trimmed.startsWith("(")) {
    return { kind: "pass" };
  }
  return { kind: "move" };
}

function parseMoveWords(entry: MoveHistory, kind: MoveKind): MoveWordItem[] {
  if (kind !== "move") return [];

  const bonusSet = new Set(
    (entry.bonusWords ?? []).map((w) => w.trim().toUpperCase()),
  );

  if (entry.wordScores && entry.wordScores.length > 0) {
    return entry.wordScores.map((ws) => {
      const upper = ws.word.trim().toUpperCase();
      const isBonus = Boolean(ws.isBonus || bonusSet.has(upper));
      return {
        word: upper,
        score: ws.score,
        isBonus,
        family: isBonus ? bonusKind(upper) : undefined,
      };
    });
  }

  return entry.word
    .split(",")
    .map((part) => part.trim().toUpperCase())
    .filter(Boolean)
    .map((word) => {
      const isBonus = bonusSet.has(word);
      return {
        word,
        isBonus,
        family: isBonus ? bonusKind(word) : undefined,
      };
    });
}

function extractMoveBonuses(
  entry: MoveHistory,
  kind: MoveKind,
  words: MoveWordItem[],
): MoveBonusBadge[] {
  if (kind !== "move") return [];

  const badges: MoveBonusBadge[] = [];

  // 1. Bonus word 2x (Bitcoin / Nostr)
  const bonusWords = words.filter((w) => w.isBonus);
  if (bonusWords.length > 0) {
    const byFamily = new Map<BonusKind, string[]>();
    for (const w of bonusWords) {
      const family = w.family ?? bonusKind(w.word);
      const list = byFamily.get(family) ?? [];
      list.push(w.word);
      byFamily.set(family, list);
    }
    for (const [family, list] of byFamily) {
      const countPrefix = list.length > 1 ? `${list.length}× ` : "";
      badges.push({
        type: family === "nostr" ? "bonus-nostr" : "bonus-bitcoin",
        label:
          family === "nostr"
            ? `${countPrefix}Nostr 2×`
            : `${countPrefix}Bitcoin 2×`,
        detail: list.join(", "),
      });
    }
  }

  // 2. Zapathon (all 7 tiles played)
  const isBingo = Boolean(entry.bingo || entry.coords.length === RACK_SIZE);
  if (isBingo) {
    badges.push({
      type: "zapathon",
      label: `Zapathon +${BINGO_BONUS}`,
    });
  }

  // 3. Board square multipliers landed on by newly placed tiles
  let zapSquares = 0;
  let dwCount = 0;
  let qlCount = 0;
  let dlCount = 0;

  for (const coord of entry.coords) {
    const parsed = parseCoord(coord);
    if (!parsed) continue;
    const mult = getMultiplier(parsed[0], parsed[1]);
    if (mult === "ZAP") zapSquares++;
    else if (mult === "DW") dwCount++;
    else if (mult === "QL") qlCount++;
    else if (mult === "DL") dlCount++;
  }

  if (typeof entry.zapBonus === "number" && entry.zapBonus > 0) {
    badges.push({
      type: "zap",
      label: `Zap +${entry.zapBonus}`,
    });
  } else if (zapSquares > 0) {
    // Legacy entry before zapBonus was stored explicitly: infer from ZAP square(s)
    badges.push({
      type: "zap",
      label: `Zap +${zapSquares * ZAP_BONUS_POINTS}`,
    });
  }

  if (dwCount > 0) {
    badges.push({
      type: "dw",
      label: dwCount > 1 ? `${dwCount}× DW` : "DW",
      detail: "Double Word",
    });
  }
  if (qlCount > 0) {
    badges.push({
      type: "ql",
      label: qlCount > 1 ? `${qlCount}× QL` : "QL",
      detail: "Quad Letter",
    });
  }
  if (dlCount > 0) {
    badges.push({
      type: "dl",
      label: dlCount > 1 ? `${dlCount}× DL` : "DL",
      detail: "Double Letter",
    });
  }

  return badges;
}

export function normalizeMoveTimestamp(ts?: number): number | undefined {
  if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) {
    return undefined;
  }
  return ts < 1e12 ? Math.round(ts * 1000) : Math.round(ts);
}

export interface FormattedMoveTimestamp {
  label: string;
  full: string;
  iso: string;
}

/**
 * Format a stored move timestamp cleanly for display in the move history list.
 */
export function formatMoveTimestamp(
  ts?: number,
  nowMs: number = Date.now(),
): FormattedMoveTimestamp | null {
  const normalized = normalizeMoveTimestamp(ts);
  if (!normalized) return null;

  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return null;

  const now = new Date(nowMs);
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startOfMoveDay = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
  const dayDiff = Math.round((startOfToday - startOfMoveDay) / 86_400_000);

  const timePart = date.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });

  let label: string;
  if (dayDiff === 0) {
    label = `Today, ${timePart}`;
  } else if (dayDiff === 1) {
    label = `Yesterday, ${timePart}`;
  } else if (date.getFullYear() === now.getFullYear()) {
    const datePart = date.toLocaleDateString([], {
      month: "short",
      day: "numeric",
    });
    label = `${datePart}, ${timePart}`;
  } else {
    const datePart = date.toLocaleDateString([], {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    label = `${datePart}, ${timePart}`;
  }

  const full = date.toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  return { label, full, iso: date.toISOString() };
}

/**
 * Build a structured, bonus-annotated move history report from GameState.
 * Works seamlessly for both newly recorded moves and legacy stored games.
 */
export function buildGameHistoryReport(state: GameState): GameHistoryReport {
  const { history, p1Score, p2Score } = state.scoring;
  const { playerOne, playerTwo, status } = state.meta;
  const turnOffset = Math.max(0, state.turn.index - history.length);
  const isComplete = turnOffset === 0;

  let runningP1 = 0;
  let runningP2 = 0;

  const p1Summary: PlayerHistorySummary = {
    pubkey: playerOne,
    turns: 0,
    wordsPlayed: 0,
    bonusWords: 0,
    zapathons: 0,
  };
  const p2Summary: PlayerHistorySummary = {
    pubkey: playerTwo,
    turns: 0,
    wordsPlayed: 0,
    bonusWords: 0,
    zapathons: 0,
  };

  const rows: MoveHistoryRow[] = history.map((entry, idx) => {
    const { kind, exchangeCount } = parseMoveKind(entry);
    const words = parseMoveWords(entry, kind);
    const bonuses = extractMoveBonuses(entry, kind, words);
    const isP1 = entry.player === playerOne;
    const isLatestTurn = idx === history.length - 1;
    const timestamp =
      normalizeMoveTimestamp(entry.timestamp) ??
      (isLatestTurn ? normalizeMoveTimestamp(state.turn.timestamp) : undefined);

    if (isP1) {
      runningP1 += entry.score;
    } else if (entry.player === playerTwo) {
      runningP2 += entry.score;
    }

    const summary = isP1 ? p1Summary : p2Summary;
    summary.turns++;
    if (kind === "move") {
      summary.wordsPlayed += Math.max(1, words.length);
      summary.bonusWords += words.filter((w) => w.isBonus).length;
      if (entry.bingo || entry.coords.length === RACK_SIZE) {
        summary.zapathons++;
      }
      if (!summary.bestWord || entry.score > summary.bestWord.score) {
        summary.bestWord = {
          word: words[0]?.word || entry.word,
          score: entry.score,
        };
      }
    }

    return {
      turnNumber: turnOffset + idx + 1,
      player: entry.player,
      kind,
      exchangeCount,
      words,
      score: entry.score,
      bonuses,
      coords: entry.coords,
      timestamp,
      playerTotalAfter: isComplete
        ? isP1
          ? runningP1
          : runningP2
        : undefined,
    };
  });

  let endAdjustment: GameHistoryReport["endAdjustment"];
  if (status === "completed" && isComplete) {
    const p1Delta = p1Score - runningP1;
    const p2Delta = p2Score - runningP2;
    if (p1Delta !== 0 || p2Delta !== 0) {
      endAdjustment = { p1Delta, p2Delta };
    }
  }

  return {
    rows,
    isComplete,
    p1Summary,
    p2Summary,
    endAdjustment,
  };
}

export interface CreditedBonusWord {
  turnNumber: number;
  word: string;
  player: string;
  pointsAdded: number;
  coords: string[];
}

export interface BonusRepairResult {
  state: GameState;
  credited: CreditedBonusWord[];
}

function getBoardTileInfo(
  tile: string | BoardTile | undefined,
): { letter: string; isBlank: boolean } | null {
  if (!tile) return null;
  if (typeof tile === "string") {
    const upper = tile.toUpperCase();
    return { letter: upper, isBlank: upper === "BLANK" };
  }
  return {
    letter: tile.letter.toUpperCase(),
    isBlank: Boolean(tile.isBlank),
  };
}

interface BoardRun {
  key: string;
  word: string;
  coords: string[];
}

function collectBoardRuns(
  board: GameState["board"],
  placedCoords: string[],
): BoardRun[] {
  const runs: BoardRun[] = [];
  const seen = new Set<string>();

  for (const coord of placedCoords) {
    const parsed = parseCoord(coord);
    if (!parsed) continue;
    const [px, py] = parsed;

    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
    ] as const) {
      let sx = px;
      let sy = py;
      while (
        sx - dx >= 0 &&
        sy - dy >= 0 &&
        getBoardTileInfo(board[`${sx - dx},${sy - dy}`])
      ) {
        sx -= dx;
        sy -= dy;
      }

      const key = `${dx},${dy}:${sx},${sy}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const letters: string[] = [];
      const coords: string[] = [];
      let cx = sx;
      let cy = sy;
      while (cx >= 0 && cx < BOARD_SIZE && cy >= 0 && cy < BOARD_SIZE) {
        const info = getBoardTileInfo(board[`${cx},${cy}`]);
        if (!info) break;
        letters.push(info.letter);
        coords.push(`${cx},${cy}`);
        cx += dx;
        cy += dy;
      }

      if (letters.length >= 2) {
        runs.push({ key, word: letters.join(""), coords });
      }
    }
  }

  return runs;
}

/**
 * Locate the board coordinates for a word played during a historical turn.
 * Prefers an exact run match; falls back to a contiguous substring if a later
 * turn extended the word (e.g., RELAY -> RELAYS).
 */
function findWordCoordsOnBoard(
  board: GameState["board"],
  targetWord: string,
  placedCoords: string[],
  usedKeys: Set<string>,
): string[] {
  const runs = collectBoardRuns(board, placedCoords);
  const placedSet = new Set(placedCoords);

  // Pass 1: exact run match
  for (const run of runs) {
    if (usedKeys.has(run.key)) continue;
    if (run.word === targetWord) {
      usedKeys.add(run.key);
      return run.coords;
    }
  }

  // Pass 2: contiguous substring match overlapping the turn's placed tiles
  let bestMatch: { key: string; coords: string[]; overlap: number } | null =
    null;
  for (const run of runs) {
    if (usedKeys.has(run.key)) continue;
    let searchFrom = 0;
    while (searchFrom <= run.word.length - targetWord.length) {
      const idx = run.word.indexOf(targetWord, searchFrom);
      if (idx === -1) break;
      const slice = run.coords.slice(idx, idx + targetWord.length);
      const overlap = slice.filter((c) => placedSet.has(c)).length;
      if (overlap > 0 && (!bestMatch || overlap > bestMatch.overlap)) {
        bestMatch = { key: `${run.key}@${idx}`, coords: slice, overlap };
      }
      searchFrom = idx + 1;
    }
  }

  if (bestMatch) {
    usedKeys.add(bestMatch.key);
    return bestMatch.coords;
  }

  return [];
}

function computeUnbonusWordScore(
  board: GameState["board"],
  wordCoords: string[],
  newTileCoords: Set<string>,
): number {
  let wordScore = 0;
  let wordMultiplier = 1;
  let zapBonus = 0;

  for (const coord of wordCoords) {
    const parsed = parseCoord(coord);
    if (!parsed) continue;
    const info = getBoardTileInfo(board[coord]);
    if (!info) continue;

    let tileScore = info.isBlank ? 0 : LETTER_VALUES[info.letter] || 0;
    if (newTileCoords.has(coord)) {
      const mult = getMultiplier(parsed[0], parsed[1]);
      if (mult === "DL") tileScore *= 2;
      else if (mult === "QL") tileScore *= 4;
      else if (mult === "DW") wordMultiplier *= 2;
      else if (mult === "ZAP") zapBonus += ZAP_BONUS_POINTS;
    }
    wordScore += tileScore;
  }

  return wordScore * wordMultiplier + zapBonus;
}

/**
 * Dev repair utility: scan a game's stored move history for valid Bitcoin/Nostr
 * bonus words that were not credited (e.g. played before the bonus word list
 * included them), and return a new GameState with updated scores, history
 * metadata, and highlighted bonusWordCoords.
 *
 * Pure and idempotent: running twice produces no changes on the second call.
 */
export function repairUncreditedBonusWords(
  state: GameState,
): BonusRepairResult {
  const { history } = state.scoring;
  const turnOffset = Math.max(0, state.turn.index - history.length);
  const credited: CreditedBonusWord[] = [];

  let p1Delta = 0;
  let p2Delta = 0;

  const repairedHistory: MoveHistory[] = history.map((entry, idx) => {
    const { kind } = parseMoveKind(entry);
    if (kind !== "move" || entry.coords.length === 0) {
      return entry;
    }

    const wordsInMove =
      entry.wordScores && entry.wordScores.length > 0
        ? entry.wordScores.map((ws) => ws.word.trim().toUpperCase())
        : entry.word
            .split(",")
            .map((w) => w.trim().toUpperCase())
            .filter(Boolean);

    if (wordsInMove.length === 0) return entry;

    const alreadyCredited = new Set<string>(
      (entry.bonusWords ?? []).map((w) => w.trim().toUpperCase()),
    );
    for (const ws of entry.wordScores ?? []) {
      if (ws.isBonus) {
        alreadyCredited.add(ws.word.trim().toUpperCase());
      }
    }

    const missingBonusWords = wordsInMove.filter(
      (word) => isBonusWord(word) && !alreadyCredited.has(word),
    );
    if (missingBonusWords.length === 0) return entry;

    const isBingo = Boolean(entry.bingo || entry.coords.length === RACK_SIZE);
    const newTileCoords = new Set(entry.coords);
    const usedRunKeys = new Set<string>();
    const nextBonusWords = [...(entry.bonusWords ?? [])];
    const nextBonusWordCoords = [...(entry.bonusWordCoords ?? [])];
    const bonusCoordSet = new Set(nextBonusWordCoords);
    const nextWordScores = entry.wordScores
      ? entry.wordScores.map((ws) => ({ ...ws }))
      : undefined;

    let entryDelta = 0;

    for (const word of missingBonusWords) {
      const wordCoords = findWordCoordsOnBoard(
        state.board,
        word,
        entry.coords,
        usedRunKeys,
      );

      let unbonusScore = 0;
      const matchingWordScore = nextWordScores?.find(
        (ws) => ws.word.trim().toUpperCase() === word && !ws.isBonus,
      );
      if (matchingWordScore) {
        unbonusScore = matchingWordScore.score;
      } else if (wordsInMove.length === 1) {
        unbonusScore = Math.max(0, entry.score - (isBingo ? BINGO_BONUS : 0));
      } else if (wordCoords.length > 0) {
        unbonusScore = computeUnbonusWordScore(
          state.board,
          wordCoords,
          newTileCoords,
        );
      }

      const pointsAdded = Math.max(
        0,
        unbonusScore * (BONUS_WORD_MULTIPLIER - 1),
      );
      entryDelta += pointsAdded;

      nextBonusWords.push(word);
      for (const c of wordCoords) {
        if (!bonusCoordSet.has(c)) {
          bonusCoordSet.add(c);
          nextBonusWordCoords.push(c);
        }
      }

      if (matchingWordScore) {
        matchingWordScore.score += pointsAdded;
        matchingWordScore.isBonus = true;
      }

      credited.push({
        turnNumber: turnOffset + idx + 1,
        word,
        player: entry.player,
        pointsAdded,
        coords: wordCoords,
      });
    }

    if (entry.player === state.meta.playerOne) {
      p1Delta += entryDelta;
    } else if (entry.player === state.meta.playerTwo) {
      p2Delta += entryDelta;
    }

    return {
      ...entry,
      score: entry.score + entryDelta,
      bonusWords: nextBonusWords,
      bonusWordCoords:
        nextBonusWordCoords.length > 0 ? nextBonusWordCoords : undefined,
      wordScores: nextWordScores,
    };
  });

  if (credited.length === 0) {
    return { state, credited };
  }

  return {
    state: {
      ...state,
      scoring: {
        ...state.scoring,
        p1Score: state.scoring.p1Score + p1Delta,
        p2Score: state.scoring.p2Score + p2Delta,
        history: repairedHistory,
      },
    },
    credited,
  };
}

export interface ThreadPostTimestampSource {
  pubkey: string;
  content: string;
  created_at: number;
  tags?: string[][];
}

interface ParsedThreadMoveSignal {
  pubkey: string;
  tsMs: number;
  played: { words: string[]; points?: number }[];
  isSwap: boolean;
  isPass: boolean;
  isHint: boolean;
}

const CLOCK_SKEW_TOLERANCE_MS = 120_000;

function extractThreadPostSignal(
  post: ThreadPostTimestampSource,
): ParsedThreadMoveSignal | null {
  const tsMs = normalizeMoveTimestamp(post.created_at);
  if (!tsMs) return null;

  const altTexts: string[] = [];
  for (const tag of post.tags ?? []) {
    if (tag[0] !== "imeta") continue;
    for (let i = 1; i < tag.length; i++) {
      if (tag[i]?.startsWith("alt ")) {
        altTexts.push(tag[i].slice(4));
      }
    }
  }

  const combined = [post.content || "", ...altTexts].join("\n");
  const played: { words: string[]; points?: number }[] = [];

  const withPointsRe =
    /\bplayed\s+["'“”]?([A-Za-z]{2,15}(?:\s*,\s*[A-Za-z]{2,15})*)["'“”]?\s+for\s+(\d+)\s+points?\b/gi;
  let match: RegExpExecArray | null;
  while ((match = withPointsRe.exec(combined)) !== null) {
    const words = match[1]
      .split(",")
      .map((w) => w.trim().toUpperCase())
      .filter(Boolean);
    const points = Number(match[2]);
    if (words.length > 0 && Number.isFinite(points)) {
      played.push({ words, points });
    }
  }

  if (played.length === 0) {
    const wordOnlyRe = /\bplayed\s+["'“”]?([A-Za-z]{2,15})["'“”]?/gi;
    while ((match = wordOnlyRe.exec(combined)) !== null) {
      const word = match[1].trim().toUpperCase();
      if (word) {
        played.push({ words: [word] });
      }
    }
  }

  const isSwap = /\bswapped\s+(?:my\s+)?tiles\b/i.test(combined);
  const isPass = /\bpassed\s+(?:my\s+turn|,)/i.test(combined);
  const isHint = /\bask(?:ed)? for a hint\b/i.test(combined);

  if (played.length === 0 && !isSwap && !isPass && !isHint) {
    return null;
  }

  return {
    pubkey: post.pubkey.toLowerCase(),
    tsMs,
    played,
    isSwap,
    isPass,
    isHint,
  };
}

function matchSignalToRow(
  signal: ParsedThreadMoveSignal,
  row: MoveHistoryRow,
): number {
  if (signal.pubkey !== row.player.toLowerCase()) return 0;

  if (row.kind === "exchange") {
    return signal.isSwap ? 2 : 0;
  }
  if (row.kind === "pass") {
    return signal.isPass ? 2 : 0;
  }
  if (row.kind === "hint") {
    return signal.isHint ? 2 : 0;
  }

  const rowWords = row.words.map((w) => w.word.toUpperCase());
  if (rowWords.length === 0) return 0;
  const primaryWord = rowWords[0];
  const rowWordSet = new Set(rowWords);
  const hasBonusWord = row.words.some((w) => w.isBonus);

  let bestScore = 0;
  for (const entry of signal.played) {
    const hasPrimary = entry.words.includes(primaryWord);
    const hasAny = entry.words.some((w) => rowWordSet.has(w));
    if (!hasPrimary && !hasAny) continue;

    if (typeof entry.points === "number") {
      const exactPoints = entry.points === row.score;
      // Allow retroactively credited bonus words whose original share post
      // recorded the pre-2x score.
      const repairedBonusPoints =
        hasBonusWord && entry.points > 0 && entry.points < row.score;
      if (!exactPoints && !repairedBonusPoints) continue;
      const quality = hasPrimary ? (exactPoints ? 4 : 3) : exactPoints ? 2 : 1;
      if (quality > bestScore) bestScore = quality;
    } else {
      const quality = hasPrimary ? 2 : 1;
      if (quality > bestScore) bestScore = quality;
    }
  }

  return bestScore;
}

/**
 * Recover move timestamps for legacy history entries (recorded before per-move
 * timestamps were saved in GameState) by matching players' public turn posts
 * in the game's Nostr thread in chronological order.
 *
 * Returns a map of `turnNumber -> timestampMs` only for rows missing a stored
 * timestamp. Never overwrites stored timestamps.
 */
export function inferMoveTimestampsFromThreadPosts(
  rows: MoveHistoryRow[],
  posts: ThreadPostTimestampSource[],
): Map<number, number> {
  const result = new Map<number, number>();
  if (rows.length === 0 || posts.length === 0) return result;

  const signals = posts
    .map(extractThreadPostSignal)
    .filter((s): s is ParsedThreadMoveSignal => s !== null)
    .sort((a, b) => a.tsMs - b.tsMs);

  if (signals.length === 0) return result;

  const used = new Set<number>();
  let minTs = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (typeof row.timestamp === "number") {
      minTs = Math.max(minTs, row.timestamp);
      continue;
    }

    // Upper bound from any subsequent row that already has a stored timestamp
    let maxTs = Number.POSITIVE_INFINITY;
    for (let j = i + 1; j < rows.length; j++) {
      if (typeof rows[j].timestamp === "number") {
        maxTs = rows[j].timestamp!;
        break;
      }
    }

    let chosenIdx = -1;
    let chosenQuality = 0;
    for (let sIdx = 0; sIdx < signals.length; sIdx++) {
      if (used.has(sIdx)) continue;
      const sig = signals[sIdx];
      if (sig.tsMs < minTs - CLOCK_SKEW_TOLERANCE_MS) continue;
      if (sig.tsMs > maxTs + CLOCK_SKEW_TOLERANCE_MS) break;

      const quality = matchSignalToRow(sig, row);
      if (quality <= 0) continue;

      // Prefer earliest strong match; upgrade only if the first candidate was weak
      if (chosenIdx === -1 || (chosenQuality < 3 && quality > chosenQuality)) {
        chosenIdx = sIdx;
        chosenQuality = quality;
        if (chosenQuality >= 3) break;
      }
    }

    if (chosenIdx !== -1) {
      used.add(chosenIdx);
      const ts = signals[chosenIdx].tsMs;
      result.set(row.turnNumber, ts);
      minTs = Math.max(minTs, ts);
    }
  }

  return result;
}

export interface ZapTimestampSource {
  senderPubkey: string;
  createdAt: number;
}

/**
 * Recover timestamps for legacy moves that were zapped without publishing a
 * public thread note. Only assigns a zap timestamp when a single missing turn
 * by that player sits cleanly inside the enclosing [prevTs, nextTs] window and
 * the zap isn't near an already-timestamped turn by the same player.
 */
export function inferMoveTimestampsFromZaps(
  rows: MoveHistoryRow[],
  knownTimestamps: Map<number, number>,
  zaps: ZapTimestampSource[],
): Map<number, number> {
  const result = new Map<number, number>();
  if (rows.length === 0 || zaps.length === 0) return result;

  const resolvedTs = (row: MoveHistoryRow): number | undefined =>
    row.timestamp ?? knownTimestamps.get(row.turnNumber);

  const normalizedZaps = zaps
    .map((z) => ({
      pubkey: z.senderPubkey.toLowerCase(),
      tsMs: normalizeMoveTimestamp(z.createdAt),
    }))
    .filter((z): z is { pubkey: string; tsMs: number } => Boolean(z.tsMs))
    .sort((a, b) => a.tsMs - b.tsMs);

  if (normalizedZaps.length === 0) return result;

  // Exclude zaps that clearly belong to an already-timestamped turn by the same player
  const ZAP_NEAR_TURN_MS = 180_000;
  const availableZaps = normalizedZaps.filter((z) => {
    for (const row of rows) {
      const ts = resolvedTs(row);
      if (typeof ts !== "number") continue;
      if (
        row.player.toLowerCase() === z.pubkey &&
        Math.abs(z.tsMs - ts) <= ZAP_NEAR_TURN_MS
      ) {
        return false;
      }
    }
    return true;
  });

  if (availableZaps.length === 0) return result;

  const usedZapIndices = new Set<number>();

  // Walk contiguous gaps of missing rows bounded by known timestamps
  let i = 0;
  while (i < rows.length) {
    if (typeof resolvedTs(rows[i]) === "number") {
      i++;
      continue;
    }

    const gapStart = i;
    while (i < rows.length && typeof resolvedTs(rows[i]) !== "number") {
      i++;
    }
    const gapEnd = i - 1;

    const prevTs = gapStart > 0 ? resolvedTs(rows[gapStart - 1]) : undefined;
    const nextTs = i < rows.length ? resolvedTs(rows[i]) : undefined;
    if (typeof prevTs !== "number" || typeof nextTs !== "number") {
      continue;
    }

    // Count how many missing rows in this gap belong to each player
    const countsByPlayer = new Map<string, MoveHistoryRow[]>();
    for (let k = gapStart; k <= gapEnd; k++) {
      const pk = rows[k].player.toLowerCase();
      const list = countsByPlayer.get(pk) ?? [];
      list.push(rows[k]);
      countsByPlayer.set(pk, list);
    }

    for (const [pk, playerRows] of countsByPlayer) {
      if (playerRows.length !== 1) continue;
      const targetRow = playerRows[0];

      const matchingIdx: number[] = [];
      for (let zIdx = 0; zIdx < availableZaps.length; zIdx++) {
        if (usedZapIndices.has(zIdx)) continue;
        const z = availableZaps[zIdx];
        if (z.pubkey !== pk) continue;
        if (z.tsMs >= prevTs && z.tsMs <= nextTs) {
          matchingIdx.push(zIdx);
        }
      }

      if (matchingIdx.length === 1) {
        usedZapIndices.add(matchingIdx[0]);
        result.set(targetRow.turnNumber, availableZaps[matchingIdx[0]].tsMs);
      }
    }
  }

  return result;
}

export interface MoveTimeBounds {
  minTs: number;
  maxTs: number;
}

/**
 * For legacy turns that occurred before per-move timestamps existed and have
 * no public thread post or zap receipt, compute their truthful [minTs, maxTs]
 * chronological window from the nearest known turns before and after them.
 */
export function computeBracketedMoveTimeBounds(
  rows: MoveHistoryRow[],
  knownTimestamps: Map<number, number>,
): Map<number, MoveTimeBounds> {
  const bounds = new Map<number, MoveTimeBounds>();
  const tsAt = (idx: number): number | undefined =>
    rows[idx].timestamp ?? knownTimestamps.get(rows[idx].turnNumber);

  const prevKnown: (number | undefined)[] = new Array(rows.length);
  let last: number | undefined;
  for (let i = 0; i < rows.length; i++) {
    const ts = tsAt(i);
    if (typeof ts === "number") {
      last = ts;
    } else {
      prevKnown[i] = last;
    }
  }

  let next: number | undefined;
  for (let i = rows.length - 1; i >= 0; i--) {
    const ts = tsAt(i);
    if (typeof ts === "number") {
      next = ts;
    } else if (
      typeof prevKnown[i] === "number" &&
      typeof next === "number" &&
      prevKnown[i]! <= next
    ) {
      bounds.set(rows[i].turnNumber, { minTs: prevKnown[i]!, maxTs: next });
    }
  }

  return bounds;
}

/**
 * Format a truthful bounded time window for a legacy move that lacks a stored
 * exact timestamp (e.g. "Today, 11:24–11:30 AM" or "Dec 7 – Dec 8").
 */
export function formatMoveTimeRange(
  minTs: number,
  maxTs: number,
  nowMs: number = Date.now(),
): { label: string; full: string } | null {
  const start = formatMoveTimestamp(minTs, nowMs);
  const end = formatMoveTimestamp(maxTs, nowMs);
  if (!start || !end) return null;

  if (start.label === end.label) {
    return {
      label: start.label,
      full: `Played around ${start.full}`,
    };
  }

  const startDate = new Date(normalizeMoveTimestamp(minTs)!);
  const endDate = new Date(normalizeMoveTimestamp(maxTs)!);
  const sameDay =
    startDate.getFullYear() === endDate.getFullYear() &&
    startDate.getMonth() === endDate.getMonth() &&
    startDate.getDate() === endDate.getDate();

  const full = `Played between ${start.full} and ${end.full}`;

  if (sameDay) {
    const commaIdx = start.label.lastIndexOf(", ");
    const dayPrefix = commaIdx >= 0 ? start.label.slice(0, commaIdx) : "";
    const startTime =
      commaIdx >= 0 ? start.label.slice(commaIdx + 2) : start.label;
    const endCommaIdx = end.label.lastIndexOf(", ");
    const endTime =
      endCommaIdx >= 0 ? end.label.slice(endCommaIdx + 2) : end.label;

    // Compact shared AM/PM suffix: "11:24 AM" + "11:30 AM" -> "11:24–11:30 AM"
    const startPeriod = /\s?(AM|PM)$/i.exec(startTime)?.[1];
    const endPeriod = /\s?(AM|PM)$/i.exec(endTime)?.[1];
    const compactStart =
      startPeriod && endPeriod && startPeriod.toUpperCase() === endPeriod.toUpperCase()
        ? startTime.replace(/\s?(AM|PM)$/i, "")
        : startTime;

    const range = `${compactStart}–${endTime}`;
    return {
      label: dayPrefix ? `${dayPrefix}, ${range}` : range,
      full,
    };
  }

  const startDay = start.label.split(", ")[0];
  const endDay = end.label.split(", ")[0];
  return {
    label: `${startDay} – ${endDay}`,
    full,
  };
}




/** The main words of the last few moves, newest first. */
export function latestWords(history: MoveHistory[], count = 3): string[] {
  return history
    .filter((entry) => entry.coords.length > 0)
    .slice(-count)
    .reverse()
    .map((entry) => entry.word.split(",")[0].trim());
}
