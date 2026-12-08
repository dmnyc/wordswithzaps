import { memo, useEffect, useRef } from "react";
import { LETTER_VALUES } from "../engine/constants";
import {
  attachTouchDrag,
  nativeDragEnabled,
  type TouchDragOptions,
} from "../utils/touchDrag";
import "./Tile.css";

interface TileProps {
  letter: string;
  isBlank?: boolean;
  isDragging?: boolean;
  isPlaced?: boolean;
  isHighlighted?: boolean;
  isBonusWord?: boolean;
  onDragStart?: (event: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd?: (event: React.DragEvent<HTMLDivElement>) => void;
  /** Lets a finger drag the tile on touch screens. */
  touchDrag?: TouchDragOptions;
}

export function Tile({
  letter,
  isBlank = false,
  isDragging = false,
  isPlaced = false,
  isHighlighted = false,
  isBonusWord = false,
  onDragStart,
  onDragEnd,
  touchDrag,
}: TileProps) {
  const ref = useRef<HTMLDivElement>(null);
  const touchDragRef = useRef(touchDrag);
  touchDragRef.current = touchDrag;
  const canTouchDrag = !!touchDrag;

  useEffect(() => {
    const el = ref.current;
    if (!el || !canTouchDrag) return;
    return attachTouchDrag(el, () => touchDragRef.current ?? null);
  }, [canTouchDrag]);

  // For unplayed blanks in rack: letter="BLANK", isBlank=true -> show empty
  // For played blanks on board: letter="P" (chosen), isBlank=true -> show "P" but 0 points
  const isUnplayedBlank = letter === "BLANK";
  const displayLetter = isUnplayedBlank ? "" : letter;
  const value = isBlank ? 0 : LETTER_VALUES[letter] || 0;
  const handleDragStart = (event: React.DragEvent<HTMLDivElement>) => {
    event.dataTransfer.setDragImage(event.currentTarget, 18, 18);
    onDragStart?.(event);
  };

  return (
    <div
      ref={ref}
      className={`tile ${isDragging ? "dragging" : ""} ${isPlaced ? "placed" : ""} ${isBlank ? "blank" : ""} ${isHighlighted ? "highlighted" : ""} ${isBonusWord ? "bonus-word" : ""}`}
      draggable={nativeDragEnabled && !!onDragStart}
      data-touch-drag={canTouchDrag || undefined}
      onDragStart={handleDragStart}
      onDragEnd={onDragEnd}
    >
      <span className="tile-letter">{displayLetter}</span>
      {value > 0 && <span className="tile-value">{value}</span>}
    </div>
  );
}

export default memo(Tile);
