/**
 * Touch drag for tiles.
 *
 * Mobile browsers don't run HTML5 drag-and-drop reliably, so on touch we move
 * a floating copy of the tile ourselves and hand the drop to the board or rack
 * through a DOM event. Desktop keeps using native drag-and-drop.
 *
 * Drop targets mark themselves with `data-cell="x,y"` (board squares) or
 * `data-rack-slot="i"` (rack slots), inside a container that listens for
 * TOUCH_DROP_EVENT.
 */

export type TileDragPayload =
  | { source: "rack"; index: number }
  | { source: "board"; x: number; y: number };

export const TOUCH_DROP_EVENT = "wwz-touch-drop";

export interface TouchDropDetail {
  payload: TileDragPayload;
}

export interface TouchDragOptions {
  payload: TileDragPayload;
  /** Called when the finger starts dragging. Return false to cancel. */
  onStart?: () => boolean | void;
  /** Called when the drag ends, dropped or not. */
  onEnd?: () => void;
}

/** Movement (px) before a touch counts as a drag rather than a tap. */
const DRAG_THRESHOLD = 6;
/** How far above the finger the lifted tile floats, so the finger doesn't hide it. */
const LIFT = 40;
const DROP_SELECTOR = "[data-cell], [data-rack-slot], [data-rack]";

/**
 * Native HTML5 drag on phones and tablets can fight the touch drag (iOS starts
 * its own drag on a long press), so tiles only use it with a mouse or trackpad.
 */
export const nativeDragEnabled =
  typeof window === "undefined" ||
  typeof window.matchMedia !== "function" ||
  !window.matchMedia("(hover: none) and (pointer: coarse)").matches;

function findDropTarget(x: number, y: number): HTMLElement | null {
  const el = document.elementFromPoint(x, y);
  return el instanceof Element
    ? (el.closest(DROP_SELECTOR) as HTMLElement | null)
    : null;
}

interface Highlight {
  el: HTMLElement;
  classes: string[];
}

/**
 * What to highlight for a drop on `target`, or null for nothing:
 * - an empty board square;
 * - for a rack tile over another rack slot, an insertion bar on the side of
 *   that slot where the tile will land;
 * - for a board tile over the rack, the whole rack (it goes back to its spot).
 */
function highlightFor(
  target: HTMLElement,
  payload: TileDragPayload,
): Highlight | null {
  if (target.hasAttribute("data-cell")) {
    return target.querySelector(".tile")
      ? null
      : { el: target, classes: ["drag-over"] };
  }
  if (payload.source === "board") {
    const rack = target.closest<HTMLElement>("[data-rack]");
    return rack ? { el: rack, classes: ["drag-over"] } : null;
  }
  if (!target.hasAttribute("data-rack-slot")) return null;
  const index = Number(target.dataset.rackSlot);
  if (index === payload.index) return null;
  return {
    el: target,
    classes: ["drag-over", rackDropSide(payload.index, index)],
  };
}

/**
 * Dropping rack tile `from` on slot `to` puts it at index `to`, so it lands
 * after that slot's tile when moving right and before it when moving left.
 */
export function rackDropSide(from: number, to: number) {
  return to > from ? "drop-after" : "drop-before";
}

/**
 * On-screen width of a tile on the board, pinch zoom included, or null when
 * there's no board. Board tiles are their square minus 4px (Tile.css).
 */
export function boardTileSize(): number | null {
  const cell = document.querySelector<HTMLElement>("[data-cell]");
  if (!cell?.offsetWidth) return null;
  const zoom = cell.getBoundingClientRect().width / cell.offsetWidth;
  return Math.max(0, (cell.offsetWidth - 4) * zoom);
}

/**
 * Resize a copy of a tile (a drag preview, outside the board) to `size` px,
 * with letter and value in the board's proportions.
 */
export function sizeTileCopy(copy: HTMLElement, size: number): void {
  copy.style.width = `${size}px`;
  copy.style.height = `${size}px`;
  const letter = copy.querySelector<HTMLElement>(".tile-letter");
  const value = copy.querySelector<HTMLElement>(".tile-value");
  if (letter) letter.style.fontSize = `${size * 0.54}px`;
  if (value) value.style.fontSize = `${size * 0.24}px`;
}

/**
 * Attaches touch drag to a tile element. Returns a cleanup function.
 * `getOptions` is read on every touch, so callers can pass fresh props.
 */
export function attachTouchDrag(
  el: HTMLElement,
  getOptions: () => TouchDragOptions | null,
): () => void {
  let touchId: number | null = null;
  let startX = 0;
  let startY = 0;
  let dragging = false;
  let ghost: HTMLElement | null = null;
  let highlighted: Highlight | null = null;
  // Outline of the target square drawn above the lifted tile, which would
  // otherwise cover the square's own highlight.
  let marker: HTMLElement | null = null;
  let active: TouchDragOptions | null = null;
  let suppressClickUntil = 0;
  // The lifted copy is the source tile's size, growing to the board tile's
  // size over a scaled-up board so it doesn't jump when it lands. It never
  // shrinks: on phones board tiles are tiny and the copy must stay visible
  // above the finger.
  let sourceSize = 0;
  let boardSize: number | null = null;
  let ghostSize = 0;

  const sizeGhost = (overBoard: boolean) => {
    if (!ghost) return;
    const size = overBoard && boardSize ? Math.max(boardSize, sourceSize) : sourceSize;
    if (!size || Math.abs(size - ghostSize) < 0.5) return;
    ghostSize = size;
    sizeTileCopy(ghost, size);
  };

  const findTouch = (list: TouchList) => {
    for (let i = 0; i < list.length; i++) {
      if (list[i].identifier === touchId) return list[i];
    }
    return null;
  };

  const setHighlight = (target: HTMLElement | null) => {
    const next = target && active ? highlightFor(target, active.payload) : null;
    if (
      next?.el === highlighted?.el &&
      next?.classes.join() === highlighted?.classes.join()
    )
      return;
    highlighted?.el.classList.remove(...highlighted.classes);
    next?.el.classList.add(...next.classes);
    highlighted = next;
    sizeGhost(Boolean(next?.el.hasAttribute("data-cell")));

    if (next?.el.hasAttribute("data-cell")) {
      const r = next.el.getBoundingClientRect();
      if (!marker) {
        marker = document.createElement("div");
        marker.className = "tile-drop-marker";
        marker.setAttribute("aria-hidden", "true");
        document.body.appendChild(marker);
      }
      marker.style.transform = `translate(${r.left}px, ${r.top}px)`;
      marker.style.width = `${r.width}px`;
      marker.style.height = `${r.height}px`;
    } else {
      marker?.remove();
      marker = null;
    }
  };

  // Aim with the lifted tile, except over the rack: there the lifted tile sits
  // over the board, so aim with the finger to keep rack moves on the rack.
  const targetAt = (x: number, y: number) => {
    const underFinger = findDropTarget(x, y);
    if (underFinger?.closest("[data-rack]")) return underFinger;
    return findDropTarget(x, y - LIFT) ?? underFinger;
  };

  const moveGhost = (x: number, y: number) => {
    if (!ghost) return;
    ghost.style.transform = `translate(${x}px, ${y - LIFT}px) translate(-50%, -50%) scale(1.25)`;
  };

  const beginDrag = (x: number, y: number) => {
    if (!active || active.onStart?.() === false) {
      reset();
      return;
    }
    dragging = true;
    sourceSize = el.getBoundingClientRect().width;
    boardSize = boardTileSize();
    ghostSize = 0;
    ghost = el.cloneNode(true) as HTMLElement;
    ghost.classList.remove("dragging", "highlighted", "bonus-word");
    ghost.classList.add("tile-touch-ghost");
    ghost.removeAttribute("draggable");
    ghost.setAttribute("aria-hidden", "true");
    document.body.appendChild(ghost);
    sizeGhost(Boolean(el.closest("[data-cell]")));
    moveGhost(x, y);
    el.classList.add("dragging");
    navigator.vibrate?.(10);
  };

  const reset = () => {
    setHighlight(null);
    ghost?.remove();
    ghost = null;
    if (dragging) {
      el.classList.remove("dragging");
      active?.onEnd?.();
    }
    dragging = false;
    touchId = null;
    active = null;
  };

  const onTouchStart = (e: TouchEvent) => {
    if (touchId !== null || e.touches.length > 1) {
      // A second finger means a pinch, not a drag.
      if (!dragging) reset();
      return;
    }
    const options = getOptions();
    if (!options) return;
    const touch = e.changedTouches[0];
    touchId = touch.identifier;
    startX = touch.clientX;
    startY = touch.clientY;
    active = options;
  };

  const onTouchMove = (e: TouchEvent) => {
    if (touchId === null) return;
    const touch = findTouch(e.changedTouches);
    if (!touch) return;

    if (!dragging) {
      if (e.touches.length > 1) {
        reset();
        return;
      }
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      beginDrag(touch.clientX, touch.clientY);
      if (!dragging) return;
    }

    // Keep the page and the zoomable board from scrolling or panning.
    e.preventDefault();
    e.stopPropagation();
    moveGhost(touch.clientX, touch.clientY);
    setHighlight(targetAt(touch.clientX, touch.clientY));
  };

  const onTouchEnd = (e: TouchEvent) => {
    if (touchId === null) return;
    const touch = findTouch(e.changedTouches);
    if (!touch) return;

    if (dragging) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickUntil = Date.now() + 400;
      const payload = active?.payload;
      const target =
        e.type === "touchend" ? targetAt(touch.clientX, touch.clientY) : null;
      reset();
      if (target && payload) {
        target.dispatchEvent(
          new CustomEvent<TouchDropDetail>(TOUCH_DROP_EVENT, {
            bubbles: true,
            detail: { payload },
          }),
        );
      }
      return;
    }
    reset();
  };

  // A finished drag shouldn't also count as a tap on the tile.
  const onClick = (e: MouseEvent) => {
    if (Date.now() < suppressClickUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  el.addEventListener("touchstart", onTouchStart, { passive: true });
  el.addEventListener("touchmove", onTouchMove, { passive: false });
  el.addEventListener("touchend", onTouchEnd, { passive: false });
  el.addEventListener("touchcancel", onTouchEnd, { passive: false });
  el.addEventListener("click", onClick, true);

  return () => {
    reset();
    el.removeEventListener("touchstart", onTouchStart);
    el.removeEventListener("touchmove", onTouchMove);
    el.removeEventListener("touchend", onTouchEnd);
    el.removeEventListener("touchcancel", onTouchEnd);
    el.removeEventListener("click", onClick, true);
  };
}

/** Listens for touch drops inside `el`. Returns a cleanup function. */
export function onTouchDrop(
  el: HTMLElement,
  handler: (payload: TileDragPayload, target: HTMLElement) => void,
): () => void {
  const listener = (e: Event) => {
    const detail = (e as CustomEvent<TouchDropDetail>).detail;
    if (detail?.payload && e.target instanceof HTMLElement) {
      handler(detail.payload, e.target);
    }
  };
  el.addEventListener(TOUCH_DROP_EVENT, listener);
  return () => el.removeEventListener(TOUCH_DROP_EVENT, listener);
}
