import { memo, useEffect, useRef, type CSSProperties } from "react";
import { LETTER_VALUES } from "../engine/constants";
import {
  attachTouchDrag,
  boardTileSize,
  nativeDragEnabled,
  sizeTileCopy,
  type TouchDragOptions,
} from "../utils/touchDrag";
import "./Tile.css";

interface TileProps {
  letter: string;
  isBlank?: boolean;
  isDragging?: boolean;
  isPlaced?: boolean;
  isHighlighted?: boolean;
  /** A Bitcoin or Nostr bonus word: orange or purple. */
  bonusWord?: "bitcoin" | "nostr";
  /**
   * "column,row,width,height": this tile's place in its bonus word, in tiles.
   * The 2.0 metal's light falls across the whole word.
   */
  bonusLight?: string;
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
  bonusWord,
  bonusLight,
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
  // Mouse drags: the browser's drag image can't change size mid-drag, so on
  // a board scaled larger than the rack, a rack tile is shown at board-tile
  // size, where it's headed, instead of landing and suddenly growing.
  const handleDragStart = (event: React.DragEvent<HTMLDivElement>) => {
    const tile = event.currentTarget;
    const own = tile.getBoundingClientRect().width;
    const board = boardTileSize();
    if (board && board > own + 2) {
      const copy = tile.cloneNode(true) as HTMLElement;
      copy.classList.remove("dragging", "highlighted", "bonus-word", "bonus-bitcoin", "bonus-nostr");
      copy.classList.add("tile-drag-image");
      sizeTileCopy(copy, board);
      document.body.appendChild(copy);
      event.dataTransfer.setDragImage(copy, board / 2, board / 2);
      // The browser snapshots it synchronously; remove it after.
      setTimeout(() => copy.remove(), 0);
    } else {
      event.dataTransfer.setDragImage(tile, own / 2, own / 2);
    }
    onDragStart?.(event);
  };

  const [col, row, cols, rows] = bonusLight?.split(",") ?? [];

  return (
    <div
      ref={ref}
      style={
        bonusLight
          ? ({ "--col": col, "--row": row, "--cols": cols, "--rows": rows } as CSSProperties)
          : undefined
      }
      className={`tile ${isDragging ? "dragging" : ""} ${isPlaced ? "placed" : ""} ${isBlank ? "blank" : ""} ${isHighlighted ? "highlighted" : ""} ${bonusWord ? `bonus-word bonus-${bonusWord}` : ""}`}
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
