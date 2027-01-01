import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  BOARD_SIZE,
  CENTER_POSITION,
  getMultiplier,
  MultiplierType,
} from "../engine/constants";
import type { TilePlacement } from "../types/game";
import type { BonusRun } from "../utils/moveCard";
import Tile from "./Tile";
import { onTouchDrop, type TouchDragOptions } from "../utils/touchDrag";
import "./Board.css";

interface BoardTile {
  letter: string;
  isBlank?: boolean;
}

interface BoardProps {
  board: Record<string, string | BoardTile>;
  pendingPlacements: TilePlacement[];
  selectedTileIndex: number | null;
  onPlaceTile: (x: number, y: number) => void;
  onRemoveTile: (x: number, y: number) => void;
  onMoveTile: (fromX: number, fromY: number, toX: number, toY: number) => void;
  disabled?: boolean;
  isFirstMove?: boolean;
  highlightCoords?: Set<string>;
  /** A suggested empty square ("x,y"); it glows. */
  hintCoord?: string | null;
  /** Where the word being placed continues ("x,y"): a tap places the rack's first tile. */
  nextCoord?: string | null;
  /** The computer is putting tiles down: highlighted ones drop in. */
  opponentPlacing?: boolean;
  /** Bonus-word tiles and their family (Bitcoin orange, Nostr purple). */
  bonusWordCoords?: Map<string, BonusRun>;
}

/** A second click this soon belongs to the one that put the tile down. */
const DOUBLE_CLICK_MS = 500;

function getCellClass(multiplier: MultiplierType): string {
  switch (multiplier) {
    case "DW":
      return "cell-dw";
    case "QL":
      return "cell-ql";
    case "DL":
      return "cell-dl";
    case "ZAP":
      return "cell-zap";
    default:
      return "";
  }
}

function getCellLabel(multiplier: MultiplierType): ReactNode {
  switch (multiplier) {
    case "DW":
      return "DW";
    case "QL":
      return "QL";
    case "DL":
      return "DL";
    case "ZAP":
      return (
        <img
          src="/assets/bolt-yellow.svg"
          alt=""
          className="cell-bolt"
          aria-hidden="true"
        />
      );
    default:
      return "";
  }
}

interface CellHandlers {
  dragOver: (e: React.DragEvent, x: number, y: number) => void;
  dragLeave: (e: React.DragEvent) => void;
  drop: (e: React.DragEvent, x: number, y: number) => void;
  click: (x: number, y: number) => void;
  pendingDragStart: (e: React.DragEvent<HTMLDivElement>, x: number, y: number) => void;
  /** Touch drag options for the pending tile on square (x, y). */
  pendingTouchDrag: (x: number, y: number) => TouchDragOptions;
}

interface BoardCellProps {
  x: number;
  y: number;
  letter?: string;
  isPlacedBlank: boolean;
  pendingLetter?: string;
  pendingIsBlank?: boolean;
  isDraggedOver: boolean;
  isTapTarget: boolean;
  isHighlighted: boolean;
  isHint: boolean;
  isNext: boolean;
  bonusWord?: "bitcoin" | "nostr";
  bonusLight?: string;
  isFirstMove: boolean;
  handlers: CellHandlers;
}

/**
 * One board square. Memoized with plain props so a drag, hover, or new pending
 * tile re-renders only the squares it touches, not all 225.
 */
const BoardCell = memo(function BoardCell({
  x,
  y,
  letter,
  isPlacedBlank,
  pendingLetter,
  pendingIsBlank,
  isDraggedOver,
  isTapTarget,
  isHighlighted,
  isHint,
  isNext,
  bonusWord,
  bonusLight,
  isFirstMove,
  handlers,
}: BoardCellProps) {
  const multiplier = getMultiplier(x, y);
  const isCenter = x === CENTER_POSITION.x && y === CENTER_POSITION.y;
  return (
    <div
      data-cell={`${x},${y}`}
      className={`board-cell ${getCellClass(multiplier)} ${isCenter ? "cell-center" : ""} ${isCenter && isFirstMove ? "cell-center-glow" : ""} ${isHint ? "cell-hint" : ""} ${isDraggedOver ? "drag-over" : ""} ${isTapTarget ? "tap-target" : ""} ${isNext ? "cell-next" : ""}`}
      onDragOver={(e) => handlers.dragOver(e, x, y)}
      onDragLeave={handlers.dragLeave}
      onDrop={(e) => handlers.drop(e, x, y)}
      onClick={() => handlers.click(x, y)}
    >
      {letter ? (
        <Tile
          letter={letter}
          isBlank={isPlacedBlank}
          isPlaced
          isHighlighted={isHighlighted}
          bonusWord={bonusWord}
          bonusLight={bonusLight}
        />
      ) : pendingLetter ? (
        <Tile
          letter={pendingLetter}
          isBlank={pendingIsBlank}
          onDragStart={(e) => handlers.pendingDragStart(e, x, y)}
          touchDrag={handlers.pendingTouchDrag(x, y)}
        />
      ) : (
        <span className="cell-label">{getCellLabel(multiplier)}</span>
      )}
    </div>
  );
});

export function Board({
  board,
  pendingPlacements,
  selectedTileIndex,
  onPlaceTile,
  onRemoveTile,
  onMoveTile,
  disabled = false,
  isFirstMove = false,
  highlightCoords,
  hintCoord,
  nextCoord,
  opponentPlacing = false,
  bonusWordCoords,
}: BoardProps) {
  const [dragOver, setDragOver] = useState<string | null>(null);
  const boardStyle = {
    ["--board-size"]: BOARD_SIZE,
  } as CSSProperties;

  const pendingByCoord = useMemo(() => {
    const map = new Map<string, TilePlacement>();
    for (const p of pendingPlacements) map.set(`${p.x},${p.y}`, p);
    return map;
  }, [pendingPlacements]);

  // Cells get one stable handlers object; it reads the latest props through a
  // ref, so changing props never changes the handlers' identity.
  const latest = useRef({
    board,
    pendingByCoord,
    selectedTileIndex,
    nextCoord,
    disabled,
    onPlaceTile,
    onRemoveTile,
    onMoveTile,
  });
  latest.current = {
    board,
    pendingByCoord,
    selectedTileIndex,
    nextCoord,
    disabled,
    onPlaceTile,
    onRemoveTile,
    onMoveTile,
  };

  // Drop a tile on square (x, y): move a pending tile from `from`, or place
  // the selected rack tile when `from` is null.
  const dropTile = (
    x: number,
    y: number,
    from: { x: number; y: number } | null,
  ) => {
    const { disabled, onMoveTile, onPlaceTile } = latest.current;
    if (disabled) return;
    if (from) onMoveTile(from.x, from.y, x, y);
    else onPlaceTile(x, y);
  };
  const dropTileRef = useRef(dropTile);
  dropTileRef.current = dropTile;

  const boardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    return onTouchDrop(el, (payload, target) => {
      const cell = target.closest<HTMLElement>("[data-cell]")?.dataset.cell;
      if (!cell) return;
      const [x, y] = cell.split(",").map(Number);
      dropTileRef.current(x, y, payload.source === "board" ? payload : null);
    });
  }, []);

  // The square a click just filled, so a double click doesn't take the tile back.
  const justPlaced = useRef({ coord: "", at: 0 });

  const handlers = useMemo<CellHandlers>(
    () => ({
      dragOver: (e, x, y) => {
        e.preventDefault();
        const coord = `${x},${y}`;
        setDragOver((prev) => (prev === coord ? prev : coord));
      },
      dragLeave: (e) => {
        // Moving onto the tile inside the square isn't leaving the square.
        const next = e.relatedTarget as Node | null;
        if (next && e.currentTarget.contains(next)) return;
        setDragOver(null);
      },
      drop: (e, x, y) => {
        e.preventDefault();
        setDragOver(null);

        const moveData = e.dataTransfer.getData("application/x-wwz-placement");
        if (moveData) {
          try {
            const parsed = JSON.parse(moveData) as { x: number; y: number };
            dropTile(x, y, parsed);
          } catch {
            // Fall through to place from rack
            dropTile(x, y, null);
          }
          return;
        }

        dropTile(x, y, null);
      },
      click: (x, y) => {
        const {
          disabled,
          pendingByCoord,
          board,
          selectedTileIndex,
          nextCoord,
          onRemoveTile,
          onPlaceTile,
        } = latest.current;
        if (disabled) return;

        const coord = `${x},${y}`;
        // Tap a pending tile to take it back
        if (pendingByCoord.has(coord)) {
          const { coord: placed, at } = justPlaced.current;
          if (placed === coord && Date.now() - at < DOUBLE_CLICK_MS) return;
          onRemoveTile(x, y);
          return;
        }

        // Square already has a permanent tile
        if (board[coord]) return;

        // Place the rack's selected tile here (tap-to-place), or its first
        // tile where the word continues
        if (selectedTileIndex !== null || coord === nextCoord) {
          justPlaced.current = { coord, at: Date.now() };
          onPlaceTile(x, y);
        }
      },
      pendingTouchDrag: (x, y) => ({
        payload: { source: "board", x, y },
        onStart: () => !latest.current.disabled,
      }),
      pendingDragStart: (e, x, y) => {
        if (latest.current.disabled) return;
        e.dataTransfer.setData(
          "application/x-wwz-placement",
          JSON.stringify({ x, y }),
        );
        e.dataTransfer.effectAllowed = "move";
      },
    }),
    [],
  );

  const cells = [];
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      const coord = `${x},${y}`;
      const tile = board[coord];
      const pending = pendingByCoord.get(coord);

      // Extract letter and isBlank from tile (handles both string and BoardTile)
      let letter: string | undefined;
      let isPlacedBlank = false;
      if (tile) {
        if (typeof tile === "string") {
          // Legacy: old blanks were stored as "BLANK" string
          if (tile === "BLANK") {
            letter = "?"; // Show ? for legacy blanks where we don't know the letter
            isPlacedBlank = true;
          } else {
            letter = tile;
          }
        } else {
          letter = tile.letter;
          isPlacedBlank = tile.isBlank || false;
        }
      }

      const bonusRun = bonusWordCoords?.get(coord);
      cells.push(
        <BoardCell
          key={coord}
          x={x}
          y={y}
          letter={letter}
          isPlacedBlank={isPlacedBlank}
          pendingLetter={pending?.letter}
          pendingIsBlank={pending?.isBlank}
          isDraggedOver={dragOver === coord}
          // Show tap target indicator when a tile is selected and cell is empty
          isTapTarget={
            selectedTileIndex !== null && !tile && !pending && !disabled
          }
          isHighlighted={Boolean(highlightCoords?.has(coord))}
          isHint={hintCoord === coord && !tile && !pending}
          isNext={nextCoord === coord && selectedTileIndex === null && !disabled}
          bonusWord={bonusRun?.kind}
          // A string, so the memo compares it by value.
          bonusLight={
            bonusRun &&
            [
              x - bonusRun.x0,
              y - bonusRun.y0,
              bonusRun.x1 - bonusRun.x0 + 1,
              bonusRun.y1 - bonusRun.y0 + 1,
            ].join(",")
          }
          isFirstMove={isFirstMove}
          handlers={handlers}
        />,
      );
    }
  }

  return (
    <div
      ref={boardRef}
      className={`board ${disabled ? "disabled" : ""} ${opponentPlacing ? "opponent-placing" : ""}`}
      style={boardStyle}
    >
      {cells}
    </div>
  );
}

export default Board;
