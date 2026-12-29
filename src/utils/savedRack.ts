/**
 * Which saved rack goes with which game state.
 *
 * A move is two events, the player's private rack and the shared game, and
 * either can fail. The rack goes out first, carrying the one before it, and
 * each says which of the player's turns it came from. So whichever game state
 * turns up, the rack that belongs to it can be told apart.
 */
import { RACK_SIZE, TILE_DISTRIBUTION } from "../engine/constants";
import type { GameState } from "../types/game";

export interface RackVersion {
  rack: string[];
  /**
   * Time of the player's turn that led to this rack, as in the move history;
   * 0 for the opening tiles. Racks saved before 1.13.0+91 don't have it.
   */
  movedAt?: number;
}

export interface SavedRack extends RackVersion {
  /** The rack before that turn, in case the turn itself never went out. */
  previous?: RackVersion;
}

/** The player's turns that changed their tiles: how many, and when the last was. */
export function rackChanges(
  state: GameState,
  player: string,
): { count: number; last: number | undefined } {
  const turns = state.scoring.history.filter(
    (h) => h.player === player && (h.coords?.length > 0 || h.word.startsWith("(EXCHANGE")),
  );
  return {
    count: turns.length,
    last: turns.length === 0 ? 0 : turns[turns.length - 1].timestamp,
  };
}

export const sameRack = (a: GameState, b: GameState, player: string): boolean => {
  const [x, y] = [rackChanges(a, player), rackChanges(b, player)];
  return x.count === y.count && x.last === y.last;
};

/** The player's rack in this game state, or null when none of these is it. */
export function rackFor(
  state: GameState,
  player: string,
  saved: (SavedRack | null | undefined)[],
): string[] | null {
  const versions = saved.flatMap((s) => (s ? [s, ...(s.previous ? [s.previous] : [])] : []));
  const { last } = rackChanges(state, player);
  const exact = versions.find((v) => v.movedAt !== undefined && v.movedAt === last);
  if (exact) return exact.rack;
  // Nothing to tell by: a rack, or a turn, from an older version of the app.
  const unmarked = versions.find((v) => v.movedAt === undefined || last === undefined);
  return unmarked?.rack ?? null;
}

const TOTAL_TILES = Object.values(TILE_DISTRIBUTION).reduce((sum, n) => sum + n, 0);

/** Tiles in the bag and on the board; the rest are on the racks. */
const tilesOutOfRacks = (state: GameState): number =>
  state.tileBag.length + Object.keys(state.board).length;

export const bothRacksDrawn = (state: GameState): boolean =>
  tilesOutOfRacks(state) <= TOTAL_TILES - 2 * RACK_SIZE;

export const noRackDrawn = (state: GameState): boolean => tilesOutOfRacks(state) === TOTAL_TILES;

/**
 * Player two's opening tiles leave the bag in a second step, which can fail or
 * be overtaken by player one's first move. Then the bag still holds them, or
 * player one has drawn some. Takes them out, swapping any that are gone for
 * tiles still there. Null when there's nothing to put right.
 */
export function takeOpeningTiles(
  state: GameState,
  player: string,
  rack: string[],
): { state: GameState; rack: string[]; changed: boolean } | null {
  if (
    player !== state.meta.playerTwo ||
    state.meta.status !== "active" ||
    rack.length === 0 ||
    rackChanges(state, player).count > 0 ||
    bothRacksDrawn(state)
  ) {
    return null;
  }
  const tileBag = [...state.tileBag];
  const kept = rack.filter((tile) => {
    const at = tileBag.indexOf(tile);
    if (at !== -1) tileBag.splice(at, 1);
    return at !== -1;
  });
  const swapped = tileBag.splice(0, rack.length - kept.length);
  return {
    state: { ...state, tileBag },
    rack: [...kept, ...swapped],
    changed: swapped.length > 0,
  };
}

const localKey = (gameId: string, player: string) => `wwz_rack_${gameId}_${player}`;

export function loadLocalRack(gameId: string, player: string): SavedRack | null {
  try {
    const found = JSON.parse(localStorage.getItem(localKey(gameId, player)) ?? "null");
    return Array.isArray(found?.rack) ? (found as SavedRack) : null;
  } catch {
    return null;
  }
}

export function saveLocalRack(gameId: string, player: string, rack: SavedRack | null): void {
  try {
    if (rack) localStorage.setItem(localKey(gameId, player), JSON.stringify(rack));
    else localStorage.removeItem(localKey(gameId, player));
  } catch {
    // Storage blocked or full: the relays have it.
  }
}
