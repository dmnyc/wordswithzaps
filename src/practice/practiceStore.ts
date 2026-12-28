import type { GameState } from "../types/game";
import type { PracticeDifficulty, PrizeLedger } from "../prizes/ledger";
import { GameEngine } from "../engine/GameEngine";
import { computeProgress } from "../prizes/rules";

export const PRACTICE_DIFFICULTIES: PracticeDifficulty[] = ["easy", "medium", "hard", "max"];

const COMPUTER_ID_PREFIX = "practice:computer:";
const STORAGE_KEY_PREFIX = "wwz_practice_game_";

export interface PracticeSessionData {
  v: 1;
  difficulty: PracticeDifficulty;
  state: GameState;
  humanRack: string[];
  computerRack: string[];
  /** True while the player is inside the Practice game view, so a refresh resumes it. */
  inGame: boolean;
  /** When the game last changed (ms), to tell which browser's copy is newer. */
  updatedAt?: number;
  /** The game this browser had before this one, which must not come back. */
  previousGameId?: string;
}

export interface PracticeDifficultyStatus {
  difficulty: PracticeDifficulty;
  label: string;
  unlocked: boolean;
  beaten: boolean;
  unlockHint?: string;
}

const sessionListeners = new Set<() => void>();

function emitSessionChange(): void {
  sessionListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      /* ignore */
    }
  });
}

// The same browser's other tabs save to the same place.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key?.startsWith(STORAGE_KEY_PREFIX)) emitSessionChange();
  });
}

export function subscribePracticeSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

export function getComputerPlayerId(difficulty: PracticeDifficulty): string {
  return `${COMPUTER_ID_PREFIX}${difficulty}`;
}

export function isComputerPlayerId(id: string): boolean {
  return id.startsWith(COMPUTER_ID_PREFIX);
}

export function formatDifficulty(difficulty: PracticeDifficulty): string {
  switch (difficulty) {
    case "easy":
      return "Easy";
    case "medium":
      return "Medium";
    case "hard":
      return "Hard";
    case "max":
      return "Max";
  }
}

/** The computer players, one per difficulty. Wordtron stays hidden until Hard is beaten. */
const COMPUTER_NAMES: Record<PracticeDifficulty, string> = {
  easy: "Rita Boock",
  medium: "Paige Turner",
  hard: "Theo Sorice",
  max: "Wordtron 9000",
};

export function getComputerName(difficulty: PracticeDifficulty): string {
  return COMPUTER_NAMES[difficulty];
}

const COMPUTER_PICTURES: Record<PracticeDifficulty, string> = {
  easy: "/assets/computer/rita-boock.svg",
  medium: "/assets/computer/paige-turner.svg",
  hard: "/assets/computer/theo-sorice.svg",
  max: "/assets/computer/wordtron-9000.svg",
};

export function getComputerPicture(difficulty: PracticeDifficulty): string {
  return COMPUTER_PICTURES[difficulty];
}

/** Name plus difficulty, e.g. "Rita Boock (Easy)", for places outside the game. */
export function getComputerLabel(difficulty: PracticeDifficulty): string {
  return `${getComputerName(difficulty)} (${formatDifficulty(difficulty)})`;
}

export function getNextDifficulty(difficulty: PracticeDifficulty): PracticeDifficulty | null {
  if (difficulty === "easy") return "medium";
  if (difficulty === "medium") return "hard";
  if (difficulty === "hard") return "max";
  return null;
}

/**
 * Determine which Practice difficulties are unlocked and beaten from the prize ledger.
 * Easy is always unlocked; Medium unlocks after beating Easy; Hard unlocks after beating Medium.
 * Beating Hard adds Wordtron, who isn't listed at all before that.
 */
export function getDifficultyStatuses(ledger: PrizeLedger): PracticeDifficultyStatus[] {
  const getGoodLevel = computeProgress(ledger)["get-good"].level;
  const easyBeaten = Boolean(ledger.earned["shuffler"]) || getGoodLevel >= 1;
  const mediumBeaten = Boolean(ledger.earned["word-nerd"]) || getGoodLevel >= 2;
  const hardBeaten = Boolean(ledger.earned["genius"]) || getGoodLevel >= 3;

  return [
    {
      difficulty: "easy",
      label: "Easy",
      unlocked: true,
      beaten: easyBeaten,
    },
    {
      difficulty: "medium",
      label: "Medium",
      unlocked: easyBeaten,
      beaten: mediumBeaten,
      unlockHint: easyBeaten ? undefined : `Beat ${getComputerName("easy")} to unlock`,
    },
    {
      difficulty: "hard",
      label: "Hard",
      unlocked: mediumBeaten,
      beaten: hardBeaten,
      unlockHint: mediumBeaten ? undefined : `Beat ${getComputerName("medium")} to unlock`,
    },
    ...(hardBeaten
      ? [
          {
            difficulty: "max" as const,
            label: "Max",
            unlocked: true,
            beaten: Boolean(ledger.earned["over-9000"]) || getGoodLevel >= 4,
          },
        ]
      : []),
  ];
}

export function isDifficultyUnlocked(
  difficulty: PracticeDifficulty,
  ledger: PrizeLedger,
): boolean {
  const status = getDifficultyStatuses(ledger).find((s) => s.difficulty === difficulty);
  return Boolean(status?.unlocked);
}

/** Pick the highest unlocked difficulty the player hasn't beaten yet (Easy for new players). */
export function getDefaultPracticeDifficulty(ledger: PrizeLedger): PracticeDifficulty {
  const statuses = getDifficultyStatuses(ledger);
  const nextUnbeaten = statuses.find((s) => s.unlocked && !s.beaten);
  if (nextUnbeaten) return nextUnbeaten.difficulty;
  return "max";
}

function storageKey(pubkey: string): string {
  return `${STORAGE_KEY_PREFIX}${pubkey.toLowerCase()}`;
}

function isValidDifficulty(value: unknown): value is PracticeDifficulty {
  return PRACTICE_DIFFICULTIES.includes(value as PracticeDifficulty);
}

export function loadPracticeSession(pubkey: string): PracticeSessionData | null {
  if (!pubkey) return null;
  try {
    const raw = localStorage.getItem(storageKey(pubkey));
    return raw ? parsePracticeSession(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** A saved or synced session, or null when it isn't one this version can play. */
export function parsePracticeSession(value: unknown): PracticeSessionData | null {
  const parsed = value as Partial<PracticeSessionData> | null;
  if (
    parsed?.v !== 1 ||
    !isValidDifficulty(parsed.difficulty) ||
    !parsed.state?.meta?.gameId ||
    typeof parsed.state.turn?.index !== "number" ||
    !Array.isArray(parsed.humanRack) ||
    !Array.isArray(parsed.computerRack)
  ) {
    return null;
  }
  return {
    v: 1,
    difficulty: parsed.difficulty,
    state: parsed.state,
    humanRack: parsed.humanRack,
    computerRack: parsed.computerRack,
    inGame: Boolean(parsed.inGame),
    ...(typeof parsed.updatedAt === "number" ? { updatedAt: parsed.updatedAt } : {}),
    ...(typeof parsed.previousGameId === "string" ? { previousGameId: parsed.previousGameId } : {}),
  };
}

const changedAt = (s: PracticeSessionData) => s.updatedAt ?? s.state.turn.timestamp ?? 0;

/**
 * Whether `a` should replace `b`. In the same game, a finished copy beats an
 * unfinished one, then the one with more turns wins. Otherwise it's the game
 * played last, but a game nobody has played in never beats one underway.
 */
export function isNewerSession(
  a: PracticeSessionData,
  b: PracticeSessionData | null,
): boolean {
  const aActive = a.state.meta.status === "active";
  if (!b) return aActive;
  const bActive = b.state.meta.status === "active";
  if (a.state.meta.gameId === b.state.meta.gameId) {
    if (aActive !== bActive) return bActive;
    const turns = a.state.turn.index - b.state.turn.index;
    return turns !== 0 ? turns > 0 : changedAt(a) > changedAt(b);
  }
  if (b.previousGameId === a.state.meta.gameId) return false;
  if (a.previousGameId === b.state.meta.gameId) return true;
  const aUnderway = aActive && a.state.turn.index > 0;
  const bUnderway = bActive && b.state.turn.index > 0;
  if (aUnderway && bActive && !bUnderway) return true;
  if (bUnderway && aActive && !aUnderway) return false;
  return changedAt(a) > changedAt(b);
}

export function savePracticeSession(pubkey: string, session: PracticeSessionData): void {
  if (!pubkey) return;
  try {
    localStorage.setItem(storageKey(pubkey), JSON.stringify(session));
  } catch (err) {
    console.warn("[Practice] Could not save practice session locally:", err);
  }
  emitSessionChange();
}

export function markPracticeInGame(pubkey: string, inGame: boolean): void {
  if (!pubkey) return;
  const existing = loadPracticeSession(pubkey);
  if (!existing || existing.inGame === inGame) return;
  savePracticeSession(pubkey, { ...existing, inGame });
}

export function clearPracticeSession(pubkey: string): void {
  if (!pubkey) return;
  try {
    localStorage.removeItem(storageKey(pubkey));
  } catch {
    /* ignore */
  }
  emitSessionChange();
}

const COLLAPSED_KEY_PREFIX = "wwz_computer_play_collapsed_";

/** Whether you folded Computer Play away, once every computer player was beaten. */
export function isComputerPlayCollapsed(pubkey: string): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY_PREFIX + pubkey.toLowerCase()) === "1";
  } catch {
    return false;
  }
}

export function setComputerPlayCollapsed(pubkey: string, collapsed: boolean): void {
  const key = COLLAPSED_KEY_PREFIX + pubkey.toLowerCase();
  try {
    if (collapsed) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    // storage blocked: it holds until the lobby closes
  }
}

/** A game nobody has played in yet, so another can take its place. */
export function isUntouchedSession(session: PracticeSessionData): boolean {
  return session.state.meta.status === "active" && session.state.turn.index === 0;
}

/**
 * Start a brand-new Practice game against the computer at `difficulty`,
 * drawing both players' initial racks locally and saving to localStorage.
 */
export function createPracticeSession(
  pubkey: string,
  difficulty: PracticeDifficulty,
): PracticeSessionData {
  const computerId = getComputerPlayerId(difficulty);
  const initial = GameEngine.initializeGame(pubkey, computerId);
  const [humanRack, bagAfterHuman] = GameEngine.drawInitialRack(initial.tileBag);
  const [computerRack, remainingBag] = GameEngine.drawInitialRack(bagAfterHuman);

  const previousGameId = loadPracticeSession(pubkey)?.state.meta.gameId;
  const session: PracticeSessionData = {
    v: 1,
    difficulty,
    state: {
      ...initial,
      tileBag: remainingBag,
    },
    humanRack,
    computerRack,
    inGame: true,
    updatedAt: Date.now(),
    ...(previousGameId ? { previousGameId } : {}),
  };

  savePracticeSession(pubkey, session);
  return session;
}
