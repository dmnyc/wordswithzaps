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
