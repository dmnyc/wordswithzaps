/** How many games it took to beat each computer player. */

import type { LedgerGame, PracticeDifficulty, PrizeLedger } from "./ledger";

export interface ComputerTries {
  /** Games up to and including the first win, or so far. */
  tries: number;
  beaten: boolean;
}

/** Computer games played to the end, since the last reset. */
function fullGames(ledger: PrizeLedger): LedgerGame[] {
  const resetAt = ledger.computerResetAt ?? 0;
  return Object.values(ledger.games)
    .filter((g) => g.source === "practice" && g.finish === "played-out")
    .filter((g) => resetAt === 0 || (g.endedAt ?? 0) > resetAt);
}

/** Every full game against the computer, whoever it was and however it ended. */
export const countComputerGames = (ledger: PrizeLedger): number => fullGames(ledger).length;

/**
 * A try is a game played to the end, won or not; forfeits don't count.
 * Counting stops at the first win, and starts over when the player resets
 * their computer wins. It comes from the ledger, so it covers old games and
 * agrees on every device.
 */
export function computerTries(ledger: PrizeLedger, difficulty: PracticeDifficulty): ComputerTries {
  const games = fullGames(ledger)
    .filter((g) => g.difficulty === difficulty)
    .sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
  const win = games.findIndex((g) => g.outcome === "won");
  return win === -1 ? { tries: games.length, beaten: false } : { tries: win + 1, beaten: true };
}

/** The computer player each Get Good level is for. */
const LEVEL_DIFFICULTY: PracticeDifficulty[] = ["easy", "medium", "hard", "max"];

/** Tries behind a prize tile. Nothing for other families, or when the winning game isn't in the ledger. */
export function prizeTries(ledger: PrizeLedger, family: string, level: number): number | undefined {
  const difficulty = family === "get-good" ? LEVEL_DIFFICULTY[level - 1] : undefined;
  if (!difficulty) return undefined;
  const { tries, beaten } = computerTries(ledger, difficulty);
  return beaten ? tries : undefined;
}

/** "3 tries". */
export const countTries = (n: number): string => `${n} ${n === 1 ? "try" : "tries"}`;

/** "first try", "4th try", "11th try", "22nd try". */
export function nthTry(n: number): string {
  if (n === 1) return "first try";
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix} try`;
}

/** What the lobby says after the level: "3 tries", "Beaten on try 4", or nothing yet. */
export function triesLabel({ tries, beaten }: ComputerTries): string {
  if (tries === 0) return "";
  return beaten ? `Beaten on try ${tries}` : countTries(tries);
}
