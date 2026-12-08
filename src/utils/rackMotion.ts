/**
 * Where each rack tile came from, so Shuffle and Clear can animate tiles
 * moving instead of swapping letters in place.
 *
 * Rack tiles have no identity beyond their letter, and two tiles with the same
 * letter look the same, so any pairing of equal letters looks right. Each new
 * slot is matched to an old slot holding the same letter, preferring the slot
 * it already sat in so unmoved tiles stay still.
 */
export type RackSource =
  | { kind: "slot"; from: number }
  | { kind: "returned"; originIndex: number }
  | { kind: "none" };

export function matchRackTiles(
  prev: string[],
  next: string[],
  /** Rack letters coming back from the board (e.g. Clear), in order. */
  returning: string[] = [],
): RackSource[] {
  const usedOld = new Set<number>();
  const result: RackSource[] = next.map(() => ({ kind: "none" }));

  // Same letter in the same slot: it didn't move.
  next.forEach((letter, i) => {
    if (prev[i] === letter) {
      usedOld.add(i);
      result[i] = { kind: "slot", from: i };
    }
  });

  next.forEach((letter, i) => {
    if (result[i].kind !== "none") return;
    const j = prev.findIndex((l, k) => l === letter && !usedOld.has(k));
    if (j !== -1) {
      usedOld.add(j);
      result[i] = { kind: "slot", from: j };
    }
  });

  // Whatever is left arrived from the board.
  const usedOrigins = new Set<number>();
  next.forEach((letter, i) => {
    if (result[i].kind !== "none") return;
    const o = returning.findIndex((l, k) => l === letter && !usedOrigins.has(k));
    if (o !== -1) {
      usedOrigins.add(o);
      result[i] = { kind: "returned", originIndex: o };
    }
  });

  return result;
}

/** Board tiles heading back to the rack, captured just before Clear. */
export interface RackReturnFlight {
  key: number;
  tiles: { letter: string; rect: { left: number; top: number; width: number; height: number } }[];
}
