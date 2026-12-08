import { useState, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import Tile from "./Tile";
import {
  onTouchDrop,
  rackDropSide,
  type TileDragPayload,
} from "../utils/touchDrag";
import { matchRackTiles, type RackReturnFlight } from "../utils/rackMotion";
import "./Rack.css";

interface RackProps {
  tiles: string[];
  selectedTile: number | null;
  onSelectTile: (index: number | null) => void;
  onReturnTile?: (x: number, y: number) => void;
  onReorder?: (tiles: string[]) => void;
  disabled?: boolean;
  shuffleKey?: number;
  exchangeMode?: boolean;
  exchangeSelection?: number[];
  onToggleExchangeSelect?: (index: number) => void;
  /** Tiles to fly back from the board (Clear). */
  returnFlight?: RackReturnFlight | null;
}

const SHUFFLE_MS = 420;
const RETURN_MS = 480;
const EASE = "cubic-bezier(0.3, 0.7, 0.25, 1)";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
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

export function Rack({
  tiles,
  selectedTile,
  onSelectTile,
  onReturnTile,
  onReorder,
  disabled = false,
  shuffleKey = 0,
  exchangeMode = false,
  exchangeSelection = [],
  onToggleExchangeSelect,
  returnFlight = null,
}: RackProps) {
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [lastTileCount, setLastTileCount] = useState(tiles.length);

  // Clear stuck drag state if tile count changes
  useEffect(() => {
    if (tiles.length !== lastTileCount) {
      setLastTileCount(tiles.length);
      setDraggingIndex(null);
      setDragOverIndex(null);
    }
  }, [tiles.length, lastTileCount]);

  // Shuffle and Clear: slide each tile from where it was (another slot, or
  // its square on the board) to its new slot. Slots keep their DOM nodes by
  // index, so this measures the new layout and plays each tile in from its
  // old position (FLIP).
  const prevTilesRef = useRef(tiles);
  const lastShuffleKeyRef = useRef(shuffleKey);
  const lastFlightKeyRef = useRef(returnFlight?.key ?? 0);
  useLayoutEffect(() => {
    const prev = prevTilesRef.current;
    prevTilesRef.current = tiles;
    const shuffled = shuffleKey !== lastShuffleKeyRef.current;
    lastShuffleKeyRef.current = shuffleKey;
    const flight =
      returnFlight && returnFlight.key !== lastFlightKeyRef.current ? returnFlight : null;
    if (flight) lastFlightKeyRef.current = flight.key;
    if ((!shuffled && !flight) || prefersReducedMotion()) return;

    const root = rackRef.current;
    if (!root || typeof Element.prototype.animate !== "function") return;
    const slots = Array.from(
      root.querySelectorAll<HTMLElement>(".rack-tiles > .rack-slot"),
    );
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
            { duration: SHUFFLE_MS, easing: EASE, delay: moved++ * 25, fill: "backwards" },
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
            { duration: RETURN_MS, easing: EASE, delay: returned++ * 55, fill: "backwards" },
          ),
        );
      }
    });
  }, [tiles, shuffleKey, returnFlight]);

  const handleDragStart = useCallback(
    (index: number) => (event: React.DragEvent<HTMLDivElement>) => {
      setDraggingIndex(index);
      onSelectTile(index);
      event.dataTransfer.setData("application/x-wwz-rack", String(index));
      event.dataTransfer.effectAllowed = "move";
    },
    [onSelectTile],
  );

  const handleDragEnd = useCallback(
    () => {
      setDraggingIndex(null);
      setDragOverIndex(null);
    },
    [],
  );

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

  const handleSlotDragOver = useCallback(
    (event: React.DragEvent<HTMLDivElement>, index: number) => {
      event.preventDefault();
      // Check if it's a rack reorder or a board return
      const rackData = event.dataTransfer.types.includes(
        "application/x-wwz-rack",
      );
      if (rackData) {
        setDragOverIndex(index);
      }
    },
    [],
  );

  const handleSlotDragLeave = useCallback(() => {
    setDragOverIndex(null);
  }, []);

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

  const handleSlotDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>, targetIndex: number) => {
      event.preventDefault();
      setDragOverIndex(null);

      // Check for rack reorder
      const rackData = event.dataTransfer.getData("application/x-wwz-rack");
      if (rackData) {
        moveTile(parseInt(rackData, 10), targetIndex);
        return;
      }

      // Check for board return
      const placementData = event.dataTransfer.getData(
        "application/x-wwz-placement",
      );
      if (placementData && onReturnTile) {
        try {
          const data = JSON.parse(placementData) as { x: number; y: number };
          onReturnTile(data.x, data.y);
        } catch {
          // Ignore malformed drops
        }
      }
    },
    [moveTile, onReturnTile],
  );

  // Touch drops: reorder onto a slot, or send a board tile back to the rack.
  const rackRef = useRef<HTMLDivElement>(null);
  const touchDropRef = useRef<(target: HTMLElement, from: TileDragPayload) => void>(
    () => {},
  );
  touchDropRef.current = (target, from) => {
    if (from.source === "board") {
      onReturnTile?.(from.x, from.y);
      return;
    }
    const slot = target.closest<HTMLElement>("[data-rack-slot]");
    if (slot) moveTile(from.index, Number(slot.dataset.rackSlot));
  };
  useEffect(() => {
    const el = rackRef.current;
    if (!el) return;
    return onTouchDrop(el, (payload, target) =>
      touchDropRef.current(target, payload),
    );
  }, []);

  const handleRackDragOver = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
    },
    [],
  );

  const handleRackDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      // Only handle board returns at rack level (not slot level)
      const placementData = event.dataTransfer.getData(
        "application/x-wwz-placement",
      );
      if (placementData && onReturnTile) {
        event.preventDefault();
        try {
          const data = JSON.parse(placementData) as { x: number; y: number };
          onReturnTile(data.x, data.y);
        } catch {
          // Ignore malformed drops
        }
      }
    },
    [onReturnTile],
  );

  return (
    <div
      ref={rackRef}
      data-rack
      className={`rack ${disabled ? "disabled" : ""}`}
      onDragOver={handleRackDragOver}
      onDrop={handleRackDrop}
    >
      <div className="rack-tiles">
        {tiles.map((letter, index) => {
          const isSelected = selectedTile === index && !exchangeMode;
          const isExchangeSelected =
            exchangeMode && exchangeSelection.includes(index);
          // Mouse drag: show where the tile will land.
          const dropClass =
            dragOverIndex === index &&
            draggingIndex !== null &&
            draggingIndex !== index
              ? `drag-over ${rackDropSide(draggingIndex, index)}`
              : "";

          return (
            <div
              key={index}
              className={`rack-slot ${isSelected ? "selected" : ""} ${isExchangeSelected ? "exchange-selected" : ""} ${dropClass} ${exchangeMode ? "exchange-mode" : ""}`}
              data-rack-slot={index}
              onClick={() => handleClick(index)}
              onDragOver={(e) => handleSlotDragOver(e, index)}
              onDragLeave={handleSlotDragLeave}
              onDrop={(e) => handleSlotDrop(e, index)}
            >
              <Tile
                letter={letter}
                isBlank={letter === "BLANK"}
                isDragging={draggingIndex === index}
                onDragStart={handleDragStart(index)}
                onDragEnd={handleDragEnd}
                touchDrag={{
                  payload: { source: "rack", index },
                  onStart: () => {
                    setDraggingIndex(index);
                    onSelectTile(index);
                  },
                  onEnd: () => setDraggingIndex(null),
                }}
              />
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
