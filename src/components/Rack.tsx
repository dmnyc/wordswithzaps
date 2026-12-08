import { useState, useCallback, useEffect, useRef } from "react";
import Tile from "./Tile";
import {
  onTouchDrop,
  rackDropSide,
  type TileDragPayload,
} from "../utils/touchDrag";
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
}: RackProps) {
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [shuffleAnimation, setShuffleAnimation] = useState(false);
  const [lastShuffleKey, setLastShuffleKey] = useState(0);
  const [lastTileCount, setLastTileCount] = useState(tiles.length);

  // Cancel animation and clear stuck drag state if tile count changes
  useEffect(() => {
    if (tiles.length !== lastTileCount) {
      setLastTileCount(tiles.length);
      setShuffleAnimation(false);
      setDraggingIndex(null);
      setDragOverIndex(null);
    }
  }, [tiles.length, lastTileCount]);

  // Trigger animation when shuffleKey changes (but not on initial render)
  useEffect(() => {
    if (shuffleKey > 0 && shuffleKey !== lastShuffleKey) {
      setLastShuffleKey(shuffleKey);
      setShuffleAnimation(true);
      // Animation is 0.6s + stagger delay (7 tiles × 60ms = 420ms)
      const timer = setTimeout(() => setShuffleAnimation(false), 1050);
      return () => clearTimeout(timer);
    }
  }, [shuffleKey, lastShuffleKey]);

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
    (_event: React.DragEvent<HTMLDivElement>) => {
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
              key={shuffleAnimation ? `${index}-${shuffleKey}` : index}
              className={`rack-slot ${isSelected ? "selected" : ""} ${isExchangeSelected ? "exchange-selected" : ""} ${dropClass} ${shuffleAnimation ? "shuffling" : ""} ${exchangeMode ? "exchange-mode" : ""}`}
              style={
                shuffleAnimation
                  ? { animationDelay: `${index * 60}ms` }
                  : undefined
              }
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
