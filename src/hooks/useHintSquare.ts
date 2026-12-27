import { useEffect, useState } from "react";
import { isHintDue } from "../engine/hint";
import { computeHintSquare } from "../engine/practiceEngine";
import type { GameState } from "../types/game";

/**
 * The square to light up on the turn after a hint. Worked out when the turn
 * comes back, so the opponent's move can't have covered it.
 */
export function useHintSquare(
  gameState: GameState | null,
  rack: string[],
  myPubkey: string,
  isMyTurn: boolean,
  onNothingFits: () => void,
): { due: boolean; square: string | null } {
  const [found, setFound] = useState<{ key: string; square: string | null } | null>(null);
  const due = Boolean(
    gameState && isMyTurn && rack.length > 0 && isHintDue(gameState, myPubkey),
  );
  const key =
    due && gameState
      ? `${gameState.meta.gameId}:${gameState.turn.index}:${[...rack].sort().join("")}`
      : null;

  useEffect(() => {
    if (!key || !gameState) return;
    let canceled = false;
    computeHintSquare(gameState.board, rack)
      .then((square) => {
        if (canceled) return;
        setFound({ key, square });
        if (!square) onNothingFits();
      })
      .catch((err) => console.warn("Hint not worked out:", err));
    return () => {
      canceled = true;
    };
    // The key stands for the turn, its board and the rack.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { due, square: key && found?.key === key ? found.square : null };
}
