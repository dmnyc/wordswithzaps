/**
 * Wordtron 9000, the hidden computer player: as hard as it gets without
 * cheating. It never sees your
 * rack or the order of the bag. Like a strong tournament player it:
 *
 * - values the tiles it keeps, not just the points it scores;
 * - plays each promising move out against racks you could be holding, and picks
 *   the one that does best on average;
 * - swaps when that beats every move;
 * - counts tiles, so once the bag is empty it knows what you hold and searches
 *   the rest of the game.
 */
import type { BoardTile, TilePlacement } from "../types/game";
import { LETTER_VALUES, RACK_SIZE, TILE_DISTRIBUTION } from "./constants";
import type { PracticeDifficulty } from "../prizes/ledger";
import { chooseComputerDecision, findAllMoves, type ComputerDecision, type FoundMove } from "./MoveFinder";
import type { WordTrie } from "./WordTrie";

type BoardMap = Record<string, string | BoardTile>;

export interface StrongPlayerOptions {
  /** How long it may think. More time plays a little better. */
  timeBudgetMs?: number;
  rng?: () => number;
  now?: () => number;
}

const DEFAULT_BUDGET_MS = 2500;
const MAX_CANDIDATES = 16;
/** Wide racks (several blanks) cost the most; in play-outs a rough answer will do. */
const ROLLOUT_NODES = 30_000;
/** How many play-outs a move's face value counts for. */
const TRUST_FACE_VALUE = 60;

/** What keeping one of each tile is worth, in points. */
const KEEP_VALUE: Record<string, number> = {
  BLANK: 24, S: 7, Z: 4, X: 4, E: 2, R: 1.5, N: 1, T: 1, A: 1, L: 0.5, H: 0.5, D: 0.5,
  C: 0.5, M: 0.5, P: 0, I: -0.5, O: -1, Y: -0.5, K: -1, B: -1.5, F: -1.5, G: -1.5,
  J: -1, W: -2.5, U: -2.5, V: -4, Q: -6,
};
/** Set by playing hundreds of games: at 1 it hoards, at 0 it wastes good tiles. */
const KEEP_WEIGHT = 0.75;
const VOWELS = new Set(["A", "E", "I", "O", "U"]);

/** How good a set of kept tiles is for the next turn. */
export function leaveValue(tiles: string[]): number {
  let value = 0;
  let vowels = 0;
  let consonants = 0;
  const seen = new Map<string, number>();
  for (const tile of tiles) {
    value += KEEP_VALUE[tile] ?? 0;
    const copies = seen.get(tile) ?? 0;
    seen.set(tile, copies + 1);
    if (tile === "BLANK") continue;
    if (copies > 0) value -= 2.5 * copies + (tile === "S" ? 2 : 0);
    if (VOWELS.has(tile)) vowels++;
    else consonants++;
  }
  if (seen.has("Q") && seen.has("U")) value += 6;
  const imbalance = Math.abs(vowels - consonants);
  if (imbalance > 1) value -= 1.5 * (imbalance - 1);
  return value * KEEP_WEIGHT;
}

const rackValue = (rack: string[]) => rack.reduce((sum, t) => sum + (LETTER_VALUES[t] ?? 0), 0);

function without(rack: string[], used: string[]): string[] {
  const rest = [...rack];
  for (const tile of used) {
    const at = rest.indexOf(tile);
    if (at >= 0) rest.splice(at, 1);
  }
  return rest;
}

const tilesOf = (placements: TilePlacement[]) =>
  placements.map((p) => (p.isBlank ? "BLANK" : p.letter));

function play(board: BoardMap, placements: TilePlacement[]): BoardMap {
  const next = { ...board };
  for (const p of placements) {
    next[`${p.x},${p.y}`] = { letter: p.letter, isBlank: p.isBlank } as BoardTile;
  }
  return next;
}

/** Every tile not on the board or in `rack`: your rack and the bag, mixed. */
export function unseenTiles(board: BoardMap, rack: string[]): string[] {
  const left: Record<string, number> = { ...TILE_DISTRIBUTION };
  for (const tile of Object.values(board)) {
    const letter = typeof tile === "string" ? tile : tile.isBlank ? "BLANK" : tile.letter;
    left[letter.toUpperCase()] = (left[letter.toUpperCase()] ?? 0) - 1;
  }
  for (const tile of rack) left[tile] = (left[tile] ?? 0) - 1;
  return Object.entries(left).flatMap(([tile, n]) => Array<string>(Math.max(0, n)).fill(tile));
}

function shuffle(tiles: string[], rng: () => number): string[] {
  const out = [...tiles];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

interface Candidate {
  decision: ComputerDecision;
  score: number;
  board: BoardMap;
  keep: string[];
  total: number;
  runs: number;
}

/** The best swaps: for each count, the tiles worth keeping. */
function swapOptions(rack: string[], bag: number): string[][] {
  if (bag < RACK_SIZE) return [];
  const options: { keep: string[]; value: number }[] = [];
  for (let mask = 0; mask < (1 << rack.length) - 1; mask++) {
    const keep = rack.filter((_, i) => mask & (1 << i));
    // Each fresh tile is worth a little more than an average one kept.
    options.push({ keep, value: leaveValue(keep) + (rack.length - keep.length) * 0.5 });
  }
  options.sort((a, b) => b.value - a.value);
  return options.slice(0, 2).map((o) => o.keep);
}

/** The move with the best points and kept tiles together, for play-outs. */
function bestReply(board: BoardMap, rack: string[], trie: WordTrie, bagLeft: number) {
  let best: FoundMove | null = null;
  let bestValue = -Infinity;
  const moves = findAllMoves(board, rack, trie, { maxSearchNodes: ROLLOUT_NODES });
  const top = moves[moves.length - 1]?.score ?? 0;
  // Sorted by score: nothing further down can catch up on kept tiles alone.
  for (let i = moves.length - 1; i >= 0 && moves[i].score > top - 30; i--) {
    const keep = without(rack, tilesOf(moves[i].placements));
    const value = moves[i].score + (bagLeft > 0 ? leaveValue(keep) : keep.length ? -rackValue(keep) : 10);
    if (value > bestValue) {
      best = moves[i];
      bestValue = value;
    }
  }
  return { move: best, value: best ? bestValue : 0 };
}

/** Play one candidate out for a turn each, against one guess at your tiles. */
function playOut(c: Candidate, unseen: string[], yourTiles: number, trie: WordTrie): number {
  const yours = unseen.slice(0, yourTiles);
  const bag = unseen.slice(yourTiles);
  const need = RACK_SIZE - c.keep.length;
  const mine = [...c.keep, ...bag.slice(0, need)];
  const bagLeft = Math.max(0, bag.length - need);
  if (mine.length === 0) return c.score + 2 * rackValue(yours);

  const reply = bestReply(c.board, yours, trie, bagLeft);
  const theirs = reply.move?.score ?? 0;
  const after = reply.move ? play(c.board, reply.move.placements) : c.board;
  if (bagLeft === 0 && reply.move?.tilesUsed === yours.length) {
    return c.score - theirs - 2 * rackValue(mine);
  }
  const next = bestReply(after, mine, trie, bagLeft);
  return c.score - theirs + next.value;
}

// ---- The endgame: every tile is known ----

class OutOfTime extends Error {}

function searchEndgame(
  board: BoardMap,
  mine: string[],
  yours: string[],
  trie: WordTrie,
  outOfTime: () => boolean,
): FoundMove | null {
  // What a position is worth to the side to move: points still to come.
  const search = (
    b: BoardMap,
    me: string[],
    them: string[],
    depth: number,
    alpha: number,
    beta: number,
    passed: boolean,
    onBest?: (move: FoundMove | null) => void,
  ): number => {
    if (outOfTime()) throw new OutOfTime();
    if (depth === 0) return rackValue(them) - rackValue(me);
    const moves = findAllMoves(b, me, trie)
      .map((move) => {
        const left = without(me, tilesOf(move.placements));
        return { move, left, order: move.score + (left.length ? -rackValue(left) : 2 * rackValue(them)) };
      })
      .sort((x, y) => y.order - x.order)
      .slice(0, depth > 2 ? 14 : 24);
    let best = -Infinity;
    for (const { move, left } of moves) {
      const value =
        left.length === 0
          ? move.score + 2 * rackValue(them)
          : move.score -
            search(play(b, move.placements), them, left, depth - 1, move.score - beta, move.score - alpha, false);
      if (value > best) {
        best = value;
        onBest?.(move);
      }
      alpha = Math.max(alpha, value);
      if (alpha >= beta) return best;
    }
    const passValue = passed
      ? rackValue(them) - rackValue(me)
      : -search(b, them, me, depth - 1, -beta, -alpha, true);
    if (passValue > best) {
      best = passValue;
      onBest?.(null);
    }
    return best;
  };

  // Out of time before the first look ahead: the best move on its face.
  let chosen: FoundMove | null = bestReply(board, mine, trie, 0).move;
  try {
    for (let depth = 1; depth <= 14; depth++) {
      let found: FoundMove | null = null;
      search(board, mine, yours, depth, -Infinity, Infinity, false, (move) => {
        found = move;
      });
      chosen = found;
    }
  } catch (err) {
    if (!(err instanceof OutOfTime)) throw err;
  }
  return chosen;
}

/** Wordtron's whole turn. */
export function chooseStrongDecision(
  board: BoardMap,
  rack: string[],
  tileBagLength: number,
  trie: WordTrie,
  options: StrongPlayerOptions = {},
): ComputerDecision {
  const rng = options.rng ?? Math.random;
  const now = options.now ?? (() => performance.now());
  const deadline = now() + (options.timeBudgetMs ?? DEFAULT_BUDGET_MS);
  const moves = findAllMoves(board, rack, trie);
  const unseen = unseenTiles(board, rack);

  if (tileBagLength === 0) {
    if (moves.length === 0) return { type: "pass" };
    const move = searchEndgame(board, rack, unseen, trie, () => now() >= deadline);
    return move ? { type: "move", move } : { type: "pass" };
  }

  const candidates: Candidate[] = moves
    .map((move): Candidate => {
      const keep = without(rack, tilesOf(move.placements));
      return {
        decision: { type: "move", move },
        score: move.score,
        board, // filled in below, for the few that are played out
        keep,
        total: 0,
        runs: 0,
      };
    })
    .sort((a, b) => b.score + leaveValue(b.keep) - a.score - leaveValue(a.keep))
    .slice(0, MAX_CANDIDATES);
  for (const c of candidates) {
    if (c.decision.type === "move") c.board = play(board, c.decision.move.placements);
  }
  for (const keep of swapOptions(rack, tileBagLength)) {
    const tiles = without(rack, keep);
    candidates.push({ decision: { type: "exchange", tiles }, score: 0, board, keep, total: 0, runs: 0 });
  }
  if (candidates.length === 0) return { type: "pass" };
  if (candidates.length === 1) return candidates[0].decision;

  // Every candidate faces the same guesses, and the field narrows as it goes.
  const yourTiles = Math.max(0, Math.min(RACK_SIZE, unseen.length - tileBagLength));
  const face = (c: Candidate) => c.score + leaveValue(c.keep);
  const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
  // A few play-outs are mostly luck, so each move starts from its face value
  // and moves toward its results as they add up.
  const rank = (field: Candidate[]): Candidate[] => {
    const played = field.filter((c) => c.runs > 0);
    const shift = played.length ? mean(played.map((c) => c.total / c.runs - face(c))) : 0;
    const value = (c: Candidate) =>
      (c.total + TRUST_FACE_VALUE * (face(c) + shift)) / (c.runs + TRUST_FACE_VALUE);
    return [...field].sort((x, y) => value(y) - value(x));
  };
  let field = candidates;
  const start = now();
  const span = Math.max(1, deadline - start);
  let cuts = 0;
  while (now() < deadline) {
    const guess = shuffle(unseen, rng);
    for (const c of field) {
      if (now() >= deadline) break;
      c.total += playOut(c, guess, yourTiles, trie);
      c.runs++;
    }
    const spent = (now() - start) / span;
    if (cuts < 3 && spent > [0.25, 0.5, 0.75][cuts] && field.length > 2) {
      field = rank(field).slice(0, Math.ceil(field.length / 2));
      cuts++;
    }
  }
  return rank(field)[0].decision;
}

/** The turn of whichever computer player this is. */
export function chooseTurn(
  board: BoardMap,
  rack: string[],
  tileBagLength: number,
  difficulty: PracticeDifficulty,
  trie: WordTrie,
  options?: StrongPlayerOptions,
): ComputerDecision {
  return difficulty === "max"
    ? chooseStrongDecision(board, rack, tileBagLength, trie, options)
    : chooseComputerDecision(board, rack, tileBagLength, difficulty, trie);
}
