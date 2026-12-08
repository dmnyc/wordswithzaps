/**
 * Dev-only playground for dragging tiles. Open with ?demo=drag on the dev
 * server. Uses the real Board, Rack, and ZoomableBoard with a few tiles on the
 * board and nothing touching relays.
 *
 * On a phone (or with touch emulation in devtools), drag rack tiles onto the
 * board, move pending tiles around, drop them back on the rack, and reorder
 * the rack. Mouse drag-and-drop works the same as in a game.
 */
import { useCallback, useMemo, useState } from "react";
import Board from "../components/Board";
import Rack from "../components/Rack";
import ZoomableBoard from "../components/ZoomableBoard";
import type { TilePlacement } from "../types/game";

const START_RACK = ["Z", "A", "P", "S", "BLANK", "E", "T"];
const BOARD: Record<string, string> = {
  "5,7": "W",
  "6,7": "O",
  "7,7": "R",
  "8,7": "D",
  "9,7": "S",
};

export default function DragDemo() {
  const [rack, setRack] = useState(START_RACK);
  const [pending, setPending] = useState<TilePlacement[]>([]);
  const [selected, setSelected] = useState<number | null>(null);

  // Like GameView: the rack only shows tiles that aren't on the board.
  const available = useMemo(() => {
    const left = [...rack];
    for (const p of pending) {
      const i = left.indexOf(p.isBlank ? "BLANK" : p.letter);
      if (i !== -1) left.splice(i, 1);
    }
    return left;
  }, [rack, pending]);

  const place = useCallback(
    (x: number, y: number) => {
      if (selected === null) return;
      const letter = available[selected];
      if (!letter || BOARD[`${x},${y}`]) return;
      if (pending.some((p) => p.x === x && p.y === y)) return;
      // Blanks become "E" here instead of opening the letter picker.
      const isBlank = letter === "BLANK";
      setPending((prev) => [
        ...prev,
        { letter: isBlank ? "E" : letter, x, y, isBlank },
      ]);
      setSelected(null);
    },
    [selected, available, pending],
  );

  const remove = useCallback((x: number, y: number) => {
    setPending((prev) => prev.filter((p) => p.x !== x || p.y !== y));
  }, []);

  const move = useCallback(
    (fx: number, fy: number, tx: number, ty: number) => {
      if (BOARD[`${tx},${ty}`]) return;
      setPending((prev) =>
        prev.some((p) => p.x === tx && p.y === ty)
          ? prev
          : prev.map((p) => (p.x === fx && p.y === fy ? { ...p, x: tx, y: ty } : p)),
      );
    },
    [],
  );

  // Like GameView: tiles on the board keep their rack spots, and the rest
  // take the new order.
  const reorder = useCallback(
    (tiles: string[]) => {
      setRack((prev) => {
        const used = pending.map((p) => (p.isBlank ? "BLANK" : p.letter));
        let next = 0;
        return prev.map((letter) => {
          const i = used.indexOf(letter);
          if (i !== -1) {
            used.splice(i, 1);
            return letter;
          }
          return tiles[next++];
        });
      });
    },
    [pending],
  );

  return (
    <div style={{ padding: 8, maxWidth: 600, margin: "0 auto" }}>
      <ZoomableBoard gameId="drag-demo">
        <Board
          board={BOARD}
          pendingPlacements={pending}
          selectedTileIndex={selected}
          onPlaceTile={place}
          onRemoveTile={remove}
          onMoveTile={move}
        />
      </ZoomableBoard>
      <Rack
        tiles={available}
        selectedTile={selected}
        onSelectTile={setSelected}
        onReturnTile={remove}
        onReorder={reorder}
      />
      <p style={{ color: "#aaa", fontSize: 13 }} data-testid="state">
        rack: {available.join(" ")} · pending:{" "}
        {pending.map((p) => `${p.letter}@${p.x},${p.y}`).join(" ") || "none"}
      </p>
      <button
        type="button"
        onClick={() => {
          setRack(START_RACK);
          setPending([]);
          setSelected(null);
        }}
      >
        Reset
      </button>
    </div>
  );
}
