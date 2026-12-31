import { prefersCalm } from "../utils/calm";
import { useState, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import Tile from "./Tile";
import {
  onTouchDrop,
  type TileDragPayload,
  type TouchDragEndInfo,
  type TouchDragMoveInfo,
  type TouchDragRect,
  type TouchDropDetail,
} from "../utils/touchDrag";
import {
  isPointInRackDragZone,
  matchRackTiles,
  rackSlotShift,
  rackTargetIndexAtX,
  type RackReturnFlight,
  type RackSlotRect,
} from "../utils/rackMotion";
import "./Rack.css";

interface RackProps {
  tiles: string[];
  selectedTile: number | null;
  onSelectTile: (index: number | null) => void;
  onReturnTile?: (x: number, y: number) => void;
  onReorder?: (tiles: string[]) => void;
  disabled?: boolean;
  /** Their turn: tiles can be put in order, not picked for the board. */
  waiting?: boolean;
  shuffleKey?: number;
  exchangeMode?: boolean;
  exchangeSelection?: number[];
  onToggleExchangeSelect?: (index: number) => void;
  /** Tiles to fly back from the board (Clear). */
  returnFlight?: RackReturnFlight | null;
}

const SHUFFLE_MS = 420;
const RETURN_MS = 480;
const LAND_MS = 240;
const SHIFT_SETTLE_MS = 250;
const EASE = "cubic-bezier(0.3, 0.7, 0.25, 1)";
const LAND_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

interface PendingLanding {
  targetIndex: number;
  fromCenter: { x: number; y: number };
  fromScale: number;
  createdAt: number;
}

interface PendingBoardReturn {
  fromCenter: { x: number; y: number };
  fromScale: number;
  createdAt: number;
}

/** Lift the tile's slot above its neighbors while it moves. */
function raiseWhile(slot: HTMLElement, animation: Animation) {
  slot.style.zIndex = "5";
  const done = () => {
    slot.style.zIndex = "";
  };
  animation.onfinish = done;
  animation.oncancel = done;
}

/** Float a tile smoothly from its release point into its rack groove. */
function animateTileLanding(
  slot: HTMLElement,
  fromCenter: { x: number; y: number },
  fromScale: number,
) {
  const carrier = slot.querySelector<HTMLElement>(".rack-tile-carrier");
  if (!carrier || typeof carrier.animate !== "function") return;
  const to = slot.getBoundingClientRect();
  const clamp = (v: number) => Math.max(-320, Math.min(320, v));
  const dx = clamp(fromCenter.x - (to.left + to.width / 2));
  const dy = clamp(fromCenter.y - (to.top + to.height / 2));
  const scale = Math.max(0.85, Math.min(1.4, fromScale));
  if (Math.hypot(dx, dy) < 2 && Math.abs(scale - 1) < 0.02) return;

  raiseWhile(
    slot,
    carrier.animate(
      [
        {
          transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
          filter: "drop-shadow(0 8px 12px rgba(0, 0, 0, 0.36))",
        },
        {
          transform: `translate(${dx * 0.06}px, ${dy * 0.06}px) scale(0.97)`,
          filter: "drop-shadow(0 1px 2px rgba(0, 0, 0, 0.18))",
          offset: 0.78,
        },
        {
          transform: "none",
          filter: "none",
        },
      ],
      { duration: LAND_MS, easing: LAND_EASE },
    ),
  );
}

function landingOriginFromGhost(
  ghostRect: TouchDragRect | null | undefined,
  fallbackX: number | undefined,
  fallbackY: number | undefined,
  slotWidth: number,
): { fromCenter: { x: number; y: number }; fromScale: number } | null {
  if (ghostRect && ghostRect.width > 0) {
    return {
      fromCenter: {
        x: ghostRect.left + ghostRect.width / 2,
        y: ghostRect.top + ghostRect.height / 2,
      },
      fromScale: slotWidth > 0 ? ghostRect.width / slotWidth : 1.2,
    };
  }
  if (typeof fallbackX === "number" && typeof fallbackY === "number") {
    return {
      fromCenter: { x: fallbackX, y: fallbackY },
      fromScale: 1.08,
    };
  }
  return null;
}

export function Rack({
  tiles,
  selectedTile,
  onSelectTile: selectTile,
  onReturnTile,
  onReorder,
  disabled = false,
  waiting = false,
  shuffleKey = 0,
  exchangeMode = false,
  exchangeSelection = [],
  onToggleExchangeSelect,
  returnFlight = null,
}: RackProps) {
  const onSelectTile = useCallback(
    (index: number | null) => {
      if (!waiting || index === null) selectTile(index);
    },
    [waiting, selectTile],
  );
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [settling, setSettling] = useState(false);
  const [boardReturnOver, setBoardReturnOver] = useState(false);
  const [slotPitch, setSlotPitch] = useState(42);
  const [landingTick, setLandingTick] = useState(0);
  const [lastTileCount, setLastTileCount] = useState(tiles.length);

  const rackRef = useRef<HTMLDivElement>(null);
  const draggingIndexRef = useRef<number | null>(null);
  const dragOverIndexRef = useRef<number | null>(null);
  const slotRectsRef = useRef<RackSlotRect[]>([]);
  const slotWidthRef = useRef<number>(36);
  const lastDragPointRef = useRef<{ x: number; y: number } | null>(null);
  const committedDropRef = useRef(false);
  const dragStartRafRef = useRef<number | null>(null);
  const settlingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingLandingRef = useRef<PendingLanding | null>(null);
  const pendingBoardReturnRef = useRef<PendingBoardReturn | null>(null);

  const clearDragStartRaf = useCallback(() => {
    if (dragStartRafRef.current !== null) {
      cancelAnimationFrame(dragStartRafRef.current);
      dragStartRafRef.current = null;
    }
  }, []);

  const clearSettling = useCallback(() => {
    if (settlingTimerRef.current !== null) {
      clearTimeout(settlingTimerRef.current);
      settlingTimerRef.current = null;
    }
    setSettling(false);
  }, []);

  const startSettling = useCallback(() => {
    if (settlingTimerRef.current !== null) {
      clearTimeout(settlingTimerRef.current);
    }
    setSettling(true);
    settlingTimerRef.current = setTimeout(() => {
      settlingTimerRef.current = null;
      setSettling(false);
    }, SHIFT_SETTLE_MS);
  }, []);

  useEffect(() => {
    return () => {
      clearDragStartRaf();
      if (settlingTimerRef.current !== null) {
        clearTimeout(settlingTimerRef.current);
      }
    };
  }, [clearDragStartRaf]);

  /** Measure the fixed groove positions and pitch before tiles start shifting. */
  const measureRackGeometry = useCallback(
    (occupiedCount: number) => {
      const root = rackRef.current;
      if (!root) return;
      const allSlots = Array.from(
        root.querySelectorAll<HTMLElement>(".rack-tiles > .rack-slot"),
      );
      if (allSlots.length === 0) return;
      const rects = allSlots.map((slot) => slot.getBoundingClientRect());
      slotRectsRef.current = rects
        .slice(0, occupiedCount)
        .map((r) => ({ left: r.left, width: r.width }));
      if (rects[0]?.width > 0) {
        slotWidthRef.current = rects[0].width;
      }
      const pitch =
        rects.length >= 2
          ? rects[1].left - rects[0].left
          : rects[0]
            ? rects[0].width + 4
            : 42;
      if (pitch > 0) setSlotPitch(pitch);
    },
    [],
  );

  // Clear stuck drag state if tile count changes
  useEffect(() => {
    if (tiles.length !== lastTileCount) {
      setLastTileCount(tiles.length);
      clearDragStartRaf();
      draggingIndexRef.current = null;
      dragOverIndexRef.current = null;
      setDraggingIndex(null);
      setDragOverIndex(null);
      setBoardReturnOver(false);
    }
  }, [tiles.length, lastTileCount, clearDragStartRaf]);

  // Shuffle, Clear, Reorder landing, and Board-return landing animations.
  const prevTilesRef = useRef(tiles);
  const lastShuffleKeyRef = useRef(shuffleKey);
  const lastFlightKeyRef = useRef(returnFlight?.key ?? 0);
  useLayoutEffect(() => {
    const prev = prevTilesRef.current;
    prevTilesRef.current = tiles;
    const shuffled = shuffleKey !== lastShuffleKeyRef.current;
    lastShuffleKeyRef.current = shuffleKey;
    const flight =
      returnFlight && returnFlight.key !== lastFlightKeyRef.current
        ? returnFlight
        : null;
    if (flight) lastFlightKeyRef.current = flight.key;

    const root = rackRef.current;
    if (!root || typeof Element.prototype.animate !== "function") {
      pendingLandingRef.current = null;
      pendingBoardReturnRef.current = null;
      return;
    }

    const slots = Array.from(
      root.querySelectorAll<HTMLElement>(".rack-tiles > .rack-slot"),
    );

    if (shuffled || flight) {
      pendingLandingRef.current = null;
      pendingBoardReturnRef.current = null;
      if (prefersCalm()) return;
      const rects = slots.map((slot) => slot.getBoundingClientRect());
      const sources = matchRackTiles(
        prev,
        tiles,
        flight?.tiles.map((t) => t.letter) ?? [],
      );

      let moved = 0;
      let returned = 0;
      sources.forEach((source, i) => {
        const slot = slots[i];
        const tile = slot?.querySelector<HTMLElement>(".tile");
        if (!slot || !tile) return;
        const to = rects[i];
        if (source.kind === "slot" && source.from !== i && rects[source.from]) {
          const from = rects[source.from];
          const dx = from.left - to.left;
          const dy = from.top - to.top;
          raiseWhile(
            slot,
            tile.animate(
              [
                { transform: `translate(${dx}px, ${dy}px)` },
                {
                  transform: `translate(${dx / 2}px, ${dy / 2 - 16}px) scale(1.08)`,
                  offset: 0.45,
                },
                { transform: "none" },
              ],
              {
                duration: SHUFFLE_MS,
                easing: EASE,
                delay: moved++ * 25,
                fill: "backwards",
              },
            ),
          );
        } else if (source.kind === "returned" && flight) {
          const from = flight.tiles[source.originIndex].rect;
          const dx = from.left + from.width / 2 - (to.left + to.width / 2);
          const dy = from.top + from.height / 2 - (to.top + to.height / 2);
          const scale = to.width > 0 ? from.width / to.width : 1;
          raiseWhile(
            slot,
            tile.animate(
              [
                { transform: `translate(${dx}px, ${dy}px) scale(${scale})` },
                {
                  transform: `translate(${dx * 0.4}px, ${dy * 0.4 - 24}px) scale(${(scale + 1.1) / 2})`,
                  offset: 0.55,
                },
                { transform: "none" },
              ],
              {
                duration: RETURN_MS,
                easing: EASE,
                delay: returned++ * 55,
                fill: "backwards",
              },
            ),
          );
        }
      });
      return;
    }

    const now = performance.now();

    // Reorder or cancel float-in landing.
    const landing = pendingLandingRef.current;
    if (landing) {
      pendingLandingRef.current = null;
      if (!prefersCalm() && now - landing.createdAt < 500) {
        const slot = slots[landing.targetIndex];
        if (slot) {
          animateTileLanding(slot, landing.fromCenter, landing.fromScale);
        }
      }
      return;
    }

    // Single board tile dragged back onto the rack.
    const boardReturn = pendingBoardReturnRef.current;
    if (boardReturn) {
      if (now - boardReturn.createdAt >= 500) {
        pendingBoardReturnRef.current = null;
        return;
      }
      if (tiles.length > prev.length) {
        pendingBoardReturnRef.current = null;
        if (prefersCalm()) return;
        const sources = matchRackTiles(prev, tiles);
        const arrivedIndex = sources.findIndex((s) => s.kind === "none");
        if (arrivedIndex !== -1 && slots[arrivedIndex]) {
          animateTileLanding(
            slots[arrivedIndex],
            boardReturn.fromCenter,
            boardReturn.fromScale,
          );
        }
      }
    }
  }, [tiles, shuffleKey, returnFlight, landingTick]);

  const moveTile = useCallback(
    (sourceIndex: number, targetIndex: number) => {
      if (!onReorder || sourceIndex === targetIndex || isNaN(sourceIndex))
        return;
      const newTiles = [...tiles];
      const [removed] = newTiles.splice(sourceIndex, 1);
      newTiles.splice(targetIndex, 0, removed);
      onReorder(newTiles);
      onSelectTile(null);
    },
    [tiles, onReorder, onSelectTile],
  );

  const handleDragStart = useCallback(
    (index: number) => (event: React.DragEvent<HTMLDivElement>) => {
      clearSettling();
      clearDragStartRaf();
      measureRackGeometry(tiles.length);
      committedDropRef.current = false;
      draggingIndexRef.current = index;
      dragOverIndexRef.current = index;
      onSelectTile(index);
      event.dataTransfer.setData("application/x-wwz-rack", String(index));
      event.dataTransfer.effectAllowed = "move";
      // Defer hiding the source tile by one frame so browsers capture the full-
      // opacity drag image before the groove opens up.
      dragStartRafRef.current = requestAnimationFrame(() => {
        dragStartRafRef.current = null;
        if (draggingIndexRef.current === index) {
          setDraggingIndex(index);
          setDragOverIndex(dragOverIndexRef.current);
        }
      });
    },
    [tiles.length, onSelectTile, clearSettling, clearDragStartRaf, measureRackGeometry],
  );

  const handleDragEnd = useCallback(() => {
    clearDragStartRaf();
    setBoardReturnOver(false);
    if (committedDropRef.current) {
      committedDropRef.current = false;
      return;
    }
    const wasShifted =
      draggingIndexRef.current !== null &&
      dragOverIndexRef.current !== null &&
      dragOverIndexRef.current !== draggingIndexRef.current;
    draggingIndexRef.current = null;
    dragOverIndexRef.current = null;
    if (wasShifted) {
      startSettling();
    }
    setDraggingIndex(null);
    setDragOverIndex(null);
  }, [clearDragStartRaf, startSettling]);

  const handleClick = useCallback(
    (index: number) => {
      if (disabled) return;

      // In exchange mode, toggle exchange selection
      if (exchangeMode && onToggleExchangeSelect) {
        onToggleExchangeSelect(index);
        return;
      }

      onSelectTile(selectedTile === index ? null : index);
    },
    [
      disabled,
      selectedTile,
      onSelectTile,
      exchangeMode,
      onToggleExchangeSelect,
    ],
  );

  const updatePointerTarget = useCallback(
    (clientX: number) => {
      if (slotRectsRef.current.length !== tiles.length) {
        measureRackGeometry(tiles.length);
      }
      const next = rackTargetIndexAtX(
        clientX,
        slotRectsRef.current,
        dragOverIndexRef.current,
      );
      if (next !== -1 && next !== dragOverIndexRef.current) {
        dragOverIndexRef.current = next;
        setDragOverIndex(next);
      }
    },
    [tiles.length, measureRackGeometry],
  );

  const handleRackDragOver = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (event.clientX !== 0 || event.clientY !== 0) {
        lastDragPointRef.current = { x: event.clientX, y: event.clientY };
      }
      const isRackDrag =
        draggingIndexRef.current !== null ||
        event.dataTransfer.types.includes("application/x-wwz-rack");
      if (isRackDrag) {
        clearDragStartRaf();
        if (draggingIndexRef.current !== null && draggingIndex === null) {
          setDraggingIndex(draggingIndexRef.current);
        }
        event.dataTransfer.dropEffect = "move";
        updatePointerTarget(event.clientX);
        return;
      }
      if (event.dataTransfer.types.includes("application/x-wwz-placement")) {
        event.dataTransfer.dropEffect = "move";
        setBoardReturnOver(true);
      }
    },
    [clearDragStartRaf, draggingIndex, updatePointerTarget],
  );

  const handleRackDragLeave = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      const related = event.relatedTarget as Node | null;
      if (related && rackRef.current?.contains(related)) return;
      const rect = rackRef.current?.getBoundingClientRect();
      if (
        rect &&
        event.clientX > rect.left &&
        event.clientX < rect.right &&
        event.clientY > rect.top &&
        event.clientY < rect.bottom
      ) {
        return;
      }
      dragOverIndexRef.current = null;
      setDragOverIndex(null);
      setBoardReturnOver(false);
    },
    [],
  );

  const handleRackDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      clearDragStartRaf();
      setBoardReturnOver(false);

      const dropPoint =
        event.clientX !== 0 || event.clientY !== 0
          ? { x: event.clientX, y: event.clientY }
          : lastDragPointRef.current;
      lastDragPointRef.current = null;

      // Rack reorder
      const rackData = event.dataTransfer.getData("application/x-wwz-rack");
      const sourceIndex = rackData
        ? parseInt(rackData, 10)
        : draggingIndexRef.current;
      if (sourceIndex !== null && !isNaN(sourceIndex)) {
        if (slotRectsRef.current.length !== tiles.length) {
          measureRackGeometry(tiles.length);
        }
        const computed = dropPoint
          ? rackTargetIndexAtX(
              dropPoint.x,
              slotRectsRef.current,
              dragOverIndexRef.current,
            )
          : -1;
        const targetIndex =
          dragOverIndexRef.current ?? (computed !== -1 ? computed : sourceIndex);
        if (dropPoint) {
          pendingLandingRef.current = {
            targetIndex,
            fromCenter: dropPoint,
            fromScale: 1.08,
            createdAt: performance.now(),
          };
        }
        committedDropRef.current = true;
        draggingIndexRef.current = null;
        dragOverIndexRef.current = null;
        setDraggingIndex(null);
        setDragOverIndex(null);
        if (sourceIndex !== targetIndex) {
          moveTile(sourceIndex, targetIndex);
        } else {
          setLandingTick((t) => t + 1);
        }
        return;
      }

      // Board return
      const placementData = event.dataTransfer.getData(
        "application/x-wwz-placement",
      );
      if (placementData && onReturnTile) {
        try {
          const data = JSON.parse(placementData) as { x: number; y: number };
          if (dropPoint) {
            pendingBoardReturnRef.current = {
              fromCenter: dropPoint,
              fromScale: 1.08,
              createdAt: performance.now(),
            };
          }
          onReturnTile(data.x, data.y);
        } catch {
          // Ignore malformed drops
        }
      }
    },
    [
      clearDragStartRaf,
      tiles.length,
      measureRackGeometry,
      moveTile,
      onReturnTile,
    ],
  );

  // Touch drag move/end callbacks for rack tiles.
  const handleTouchMove = useCallback(
    (info: TouchDragMoveInfo) => {
      if (info.overBoard) {
        if (dragOverIndexRef.current !== null) {
          dragOverIndexRef.current = null;
          setDragOverIndex(null);
        }
        return;
      }
      const rackRect = rackRef.current?.getBoundingClientRect();
      if (!rackRect || !isPointInRackDragZone(info.clientX, info.clientY, rackRect)) {
        if (dragOverIndexRef.current !== null) {
          dragOverIndexRef.current = null;
          setDragOverIndex(null);
        }
        return;
      }
      updatePointerTarget(info.clientX);
    },
    [updatePointerTarget],
  );

  const handleTouchEnd = useCallback(
    (index: number, info: TouchDragEndInfo) => {
      if (committedDropRef.current) {
        committedDropRef.current = false;
        return;
      }
      const wasShifted =
        dragOverIndexRef.current !== null && dragOverIndexRef.current !== index;
      draggingIndexRef.current = null;
      dragOverIndexRef.current = null;
      if (wasShifted) {
        startSettling();
      }
      if (!info.dropped) {
        const origin = landingOriginFromGhost(
          info.ghostRect,
          info.clientX,
          info.clientY,
          slotWidthRef.current,
        );
        if (origin) {
          pendingLandingRef.current = {
            targetIndex: index,
            ...origin,
            createdAt: performance.now(),
          };
          setLandingTick((t) => t + 1);
        }
      }
      setDraggingIndex(null);
      setDragOverIndex(null);
    },
    [startSettling],
  );

  // Touch drops: reorder onto the rack, or send a board tile back to the rack.
  const touchDropRef = useRef<
    (target: HTMLElement, from: TileDragPayload, detail: TouchDropDetail) => void
  >(() => {});
  touchDropRef.current = (target, from, detail) => {
    if (from.source === "board") {
      const origin = landingOriginFromGhost(
        detail.ghostRect,
        detail.clientX,
        detail.clientY,
        slotWidthRef.current,
      );
      if (origin) {
        pendingBoardReturnRef.current = {
          ...origin,
          createdAt: performance.now(),
        };
      }
      onReturnTile?.(from.x, from.y);
      return;
    }

    let targetIndex = dragOverIndexRef.current;
    if (targetIndex === null) {
      const slot = target.closest<HTMLElement>("[data-rack-slot]");
      if (slot && slot.dataset.rackSlot !== undefined) {
        targetIndex = Number(slot.dataset.rackSlot);
      } else if (typeof detail.clientX === "number") {
        if (slotRectsRef.current.length !== tiles.length) {
          measureRackGeometry(tiles.length);
        }
        const computed = rackTargetIndexAtX(
          detail.clientX,
          slotRectsRef.current,
          null,
        );
        targetIndex = computed !== -1 ? computed : from.index;
      } else {
        targetIndex = from.index;
      }
    }

    const origin = landingOriginFromGhost(
      detail.ghostRect,
      detail.clientX,
      detail.clientY,
      slotWidthRef.current,
    );
    if (origin) {
      pendingLandingRef.current = {
        targetIndex,
        ...origin,
        createdAt: performance.now(),
      };
    }
    committedDropRef.current = true;
    draggingIndexRef.current = null;
    dragOverIndexRef.current = null;
    setDraggingIndex(null);
    setDragOverIndex(null);

    if (from.index !== targetIndex) {
      moveTile(from.index, targetIndex);
    } else {
      setLandingTick((t) => t + 1);
    }
  };
  useEffect(() => {
    const el = rackRef.current;
    if (!el) return;
    return onTouchDrop(el, (payload, target, detail) =>
      touchDropRef.current(target, payload, detail),
    );
  }, []);

  const isDraggingAny = draggingIndex !== null;
  const isReorderingRack = draggingIndex !== null && dragOverIndex !== null;

  return (
    <div
      ref={rackRef}
      data-rack
      className={`rack${disabled ? " disabled" : ""}${isDraggingAny ? " dragging reordering" : ""}${settling ? " settling" : ""}${boardReturnOver ? " drag-over" : ""}`}
      onDragOver={handleRackDragOver}
      onDragLeave={handleRackDragLeave}
      onDrop={handleRackDrop}
    >
      <div className="rack-tiles">
        {tiles.map((letter, index) => {
          const isSelected = selectedTile === index && !exchangeMode;
          const isExchangeSelected =
            exchangeMode && exchangeSelection.includes(index);
          const isSource = draggingIndex === index;
          const isPocket = isReorderingRack && dragOverIndex === index;
          const shift = rackSlotShift(index, draggingIndex, dragOverIndex);
          const shiftPx = shift * slotPitch;

          return (
            <div
              key={index}
              className={`rack-slot${isSelected ? " selected" : ""}${isExchangeSelected ? " exchange-selected" : ""}${isSource ? " drag-source" : ""}${isSource && isReorderingRack ? " drag-source-hidden" : ""}${isPocket ? " drop-pocket" : ""}${exchangeMode ? " exchange-mode" : ""}`}
              data-rack-slot={index}
              onClick={() => handleClick(index)}
            >
              <div
                className={`rack-tile-carrier${shift !== 0 ? " shifted" : ""}`}
                style={
                  shiftPx !== 0
                    ? { transform: `translateX(${shiftPx}px)` }
                    : undefined
                }
              >
                <Tile
                  letter={letter}
                  isBlank={letter === "BLANK"}
                  isDragging={isSource}
                  onDragStart={handleDragStart(index)}
                  onDragEnd={handleDragEnd}
                  touchDrag={{
                    payload: { source: "rack", index },
                    onStart: () => {
                      clearSettling();
                      measureRackGeometry(tiles.length);
                      committedDropRef.current = false;
                      draggingIndexRef.current = index;
                      dragOverIndexRef.current = index;
                      setDraggingIndex(index);
                      setDragOverIndex(index);
                      onSelectTile(index);
                    },
                    onMove: handleTouchMove,
                    onEnd: (info) => handleTouchEnd(index, info),
                  }}
                />
              </div>
            </div>
          );
        })}
        {/* Empty slots */}
        {Array.from({ length: 7 - tiles.length }).map((_, i) => (
          <div key={`empty-${i}`} className="rack-slot empty" />
        ))}
      </div>
    </div>
  );
}

export default Rack;
