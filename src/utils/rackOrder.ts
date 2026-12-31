/**
 * Keeps the rack in the order the player put it in. New tiles always go on
 * the right.
 */

/** The same tiles, in any order. */
export function sameTiles(a: string[], b: string[]): boolean {
  return a.length === b.length && [...a].sort().join() === [...b].sort().join();
}

/** The rack without these tiles, one at a time so doubles stay. */
export function withoutTiles(rack: string[], tiles: string[]): string[] {
  const left = [...rack];
  for (const tile of tiles) {
    const i = left.indexOf(tile);
    if (i !== -1) left.splice(i, 1);
  }
  return left;
}

/** The rack after a turn: `kept` is what the player held on to, in their order. */
export function rackAfterTurn(
  rack: string[],
  used: string[],
  drawn: string[],
  kept?: string[],
): string[] {
  const left = withoutTiles(rack, used);
  return [...(kept && sameTiles(kept, left) ? kept : left), ...drawn];
}

/** The new rack, with the tiles already on screen first, in their order. */
export function inShownOrder(shown: string[], rack: string[]): string[] {
  const fresh = withoutTiles(rack, shown);
  const gone = withoutTiles(shown, rack);
  return [...withoutTiles(shown, gone), ...fresh];
}

/** A rack tile on the board, not played yet, and the rack slot it left. */
export interface Lifted {
  tile: string;
  slot: number;
}

/** The slots left empty by tiles on the board. */
export function emptySlots(rack: string[], lifted: Lifted[]): Set<number> {
  const empty = new Set<number>();
  for (const { tile, slot } of lifted) {
    // The rack can change under a turn in progress; then any copy will do.
    const at =
      rack[slot] === tile && !empty.has(slot)
        ? slot
        : rack.findIndex((t, i) => t === tile && !empty.has(i));
    if (at !== -1) empty.add(at);
  }
  return empty;
}

/**
 * Which tile the next square takes: the one to the right of the last tile
 * placed, or the first one when there's none. `slots` are those of the tiles
 * still on the rack, left to right.
 */
export function nextTileIndex(slots: number[], lastSlot: number | undefined): number {
  if (lastSlot === undefined) return 0;
  return Math.max(0, slots.findIndex((slot) => slot > lastSlot));
}

/** Puts the tiles still on the rack in a new order; those on the board keep their slots. */
export function rearrange(rack: string[], empty: Set<number>, left: string[]): string[] {
  let next = 0;
  return rack.map((tile, i) => (empty.has(i) ? tile : left[next++]));
}
