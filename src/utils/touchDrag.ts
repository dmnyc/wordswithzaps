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

/** Board squares that already hold a tile aren't drop targets. */
function canHighlight(target: HTMLElement): boolean {
  if (target.hasAttribute("data-cell")) return !target.querySelector(".tile");
  return target.hasAttribute("data-rack-slot");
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
  let highlighted: HTMLElement | null = null;
  let active: TouchDragOptions | null = null;
  let suppressClickUntil = 0;

  const findTouch = (list: TouchList) => {
    for (let i = 0; i < list.length; i++) {
      if (list[i].identifier === touchId) return list[i];
    }
    return null;
  };

  const setHighlight = (target: HTMLElement | null) => {
    const next = target && canHighlight(target) ? target : null;
    if (next === highlighted) return;
    highlighted?.classList.remove("drag-over");
    next?.classList.add("drag-over");
    highlighted = next;
  };

  // Prefer the spot under the lifted tile; fall back to under the finger.
  const targetAt = (x: number, y: number) =>
    findDropTarget(x, y - LIFT) ?? findDropTarget(x, y);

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
    ghost = el.cloneNode(true) as HTMLElement;
    ghost.classList.remove("dragging", "highlighted", "bonus-word");
    ghost.classList.add("tile-touch-ghost");
    ghost.removeAttribute("draggable");
    ghost.setAttribute("aria-hidden", "true");
    document.body.appendChild(ghost);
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
