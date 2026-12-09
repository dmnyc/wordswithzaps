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

export interface RackSlotRect {
  left: number;
  width: number;
}

/**
 * How many slot pitches a rack tile at `slotIndex` should slide aside while
 * dragging `draggingIndex` toward `targetIndex`:
 * - `-1` (left) when dragging rightward across this slot
 * - `+1` (right) when dragging leftward across this slot
 * - `0` otherwise (including the dragged tile itself)
 */
export function rackSlotShift(
  slotIndex: number,
  draggingIndex: number | null,
  targetIndex: number | null,
): -1 | 0 | 1 {
  if (
    draggingIndex === null ||
    targetIndex === null ||
    draggingIndex === targetIndex ||
    slotIndex === draggingIndex
  ) {
    return 0;
  }
  if (draggingIndex < targetIndex && slotIndex > draggingIndex && slotIndex <= targetIndex) {
    return -1;
  }
  if (draggingIndex > targetIndex && slotIndex >= targetIndex && slotIndex < draggingIndex) {
    return 1;
  }
  return 0;
}

/**
 * Resolve which occupied rack slot `clientX` targets, with a small magnetic
 * deadband around the currently locked slot so boundaries never jitter.
 */
export function rackTargetIndexAtX(
  clientX: number,
  slotRects: readonly RackSlotRect[],
  currentTarget: number | null = null,
): number {
  if (slotRects.length === 0) return -1;

  let nearest = 0;
  let nearestDist = Infinity;
  for (let i = 0; i < slotRects.length; i++) {
    const center = slotRects[i].left + slotRects[i].width / 2;
    const dist = Math.abs(clientX - center);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearest = i;
    }
  }

  if (
    currentTarget !== null &&
    currentTarget >= 0 &&
    currentTarget < slotRects.length &&
    nearest !== currentTarget
  ) {
    const currentRect = slotRects[currentTarget];
    const currentCenter = currentRect.left + currentRect.width / 2;
    const currentDist = Math.abs(clientX - currentCenter);
    const hysteresis = Math.max(4, currentRect.width * 0.14);
    if (nearestDist + hysteresis >= currentDist) {
      return currentTarget;
    }
  }

  return nearest;
}

/**
 * Forgiving hit zone around the rack for touch reordering so slight vertical
 * thumb drift while sliding horizontally stays magnetically locked to the rack.
 */
export function isPointInRackDragZone(
  clientX: number,
  clientY: number,
  rackRect: { left: number; right: number; top: number; bottom: number },
): boolean {
  return (
    clientX >= rackRect.left - 24 &&
    clientX <= rackRect.right + 24 &&
    clientY >= rackRect.top - 12 &&
    clientY <= rackRect.bottom + 36
  );
}
