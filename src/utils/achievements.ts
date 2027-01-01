import { ZAP_BONUS_POINTS, getMultiplier } from "../engine/constants";
import type { MoveHistory } from "../types/game";

/** What was special about a move. A move can have several of these at once. */
export interface MoveHighlights {
  word: string;
  score: number;
  /** All 7 tiles played. */
  zapathon: boolean;
  /** Points from corner zap squares; 0 if none was covered. */
  zapSquarePoints: number;
  /** Bitcoin and Nostr words, uppercase. */
  bonusWords: string[];
  doubleWord: boolean;
}

// The center is a zap square too, but every opening word covers it.
const CENTER = "7,7";
const CORNERS = new Set(["0,0", "0,14", "14,0", "14,14"]);

const HIGH_SCORE = 40;
const DOUBLE_WORD_SCORE = 25;

const isDoubleWord = (coord: string) => {
  const [x, y] = coord.split(",").map(Number);
  return getMultiplier(x, y) === "DW";
};

/** An opening word's free center points don't make it a good move. */
const earnedPoints = (score: number, coords: string[]) =>
  score - (coords.includes(CENTER) ? ZAP_BONUS_POINTS : 0);

/** Big enough that the turn's post offers its snapshot. */
export const isHighScore = (score: number, coords: string[]) =>
  earnedPoints(score, coords) >= HIGH_SCORE;

/** What to congratulate a move for, or null for an everyday one. */
export function moveHighlights(
  move: Pick<MoveHistory, "word" | "score" | "coords" | "bonusWords" | "zapBonus">,
): MoveHighlights | null {
  // Passes and swaps are recorded as "(pass)" and "(exchange)".
  if (move.word.startsWith("(") || move.coords.length === 0) return null;

  const highlights: MoveHighlights = {
    word: move.word.split(",")[0].trim().toUpperCase(),
    score: move.score,
    zapathon: move.coords.length === 7,
    zapSquarePoints: move.coords.some((c) => CORNERS.has(c))
      ? move.zapBonus || ZAP_BONUS_POINTS
      : 0,
    bonusWords: [...new Set((move.bonusWords ?? []).map((w) => w.trim().toUpperCase()))],
    doubleWord: move.coords.some(isDoubleWord),
  };
  const earned = earnedPoints(move.score, move.coords);
  const good =
    isBigMove(highlights) ||
    earned >= HIGH_SCORE ||
    (highlights.doubleWord && earned >= DOUBLE_WORD_SCORE);
  return good ? highlights : null;
}

/** Moves with their own animation. Other good moves get a small banner. */
export const isBigMove = (h: MoveHighlights) =>
  h.zapathon || h.zapSquarePoints > 0 || h.bonusWords.length > 0;

/** The message a congratulatory zap starts with. */
export function congratsZapMessage(h: MoveHighlights): string {
  const text = h.zapathon
    ? "Nice job on the #Zapathon!"
    : h.bonusWords.length > 0
      ? "Nice bonus word! 2x score!"
      : h.zapSquarePoints > 0
        ? "Nice job hitting the Zap Square!"
        : h.score >= HIGH_SCORE
          ? "Nice word score!"
          : "Nice job on the Double Word Score!";
  return `${text} ⚡️ #WordsWithZaps`;
}
