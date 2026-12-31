import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  TbArrowBackUp,
  TbArrowsShuffle,
  TbHandFingerRight,
  TbPlayerTrackNext,
  TbReplace,
} from "react-icons/tb";
import "./GameControls.css";
import SwapText from "./motion/SwapText";

interface GameControlsProps {
  canPlay: boolean;
  canPass: boolean;
  canExchange: boolean;
  isLoading: boolean;
  isMyTurn: boolean;
  /** Tiles are down but the word list isn't in yet, so they can't be checked. */
  waitingForWords?: boolean;
  gameOver: boolean;
  canNudge?: boolean;
  nudgeDisabled?: boolean;
  nudgeLabel?: string;
  nudgeTitle?: string;
  waitingLabel?: string;
  /** Why the tiles on the board can't be played. */
  moveHint?: string | null;
  pendingScore?: number;
  /** Their last move is worth a zap: takes the play button until a tile is down. */
  onNiceMove?: () => void;
  scorePop?: { id: number; points: number } | null;
  /** Replaces the play button once the game is over. */
  onPlayAgain?: () => void;
  playAgainLabel?: string;
  onPlay: () => void;
  onNudge?: () => void;
  onPass: () => void;
  onExchange: () => void;
  onClear: () => void;
  onShuffle: () => void;
}

/** An icon with its name; the name is hidden on narrow screens. */
function ToolButton({
  icon,
  label,
  title,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  title: string;
  onClick: () => void;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      className="control-btn secondary tool-btn"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={label}
    >
      {icon}
      <span className="tool-btn-label">{label}</span>
    </button>
  );
}

/** Room the line needs under the controls. */
const HINT_ROOM_PX = 30;

/** "isn't a playable word", or "isn't playable" where the line is too short. */
function hintWords(text: string): ReactNode {
  const [word, rest] = text.split(" a playable word");
  if (rest === undefined) return text;
  return (
    <>
      {word}
      <span className="move-hint-extra"> a</span> playable
      <span className="move-hint-extra"> word</span>
    </>
  );
}

/**
 * Why the tiles can't be played: under the controls, or above the rack when
 * the screen ends there. It floats, so the board never moves.
 */
function MoveHint({ text }: { text: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [lift, setLift] = useState<number | null>(null);
  useLayoutEffect(() => {
    const controls = ref.current?.parentElement;
    if (!text || !controls) return;
    const { top, bottom } = controls.getBoundingClientRect();
    const rack = controls.previousElementSibling?.getBoundingClientRect();
    setLift(
      window.innerHeight - bottom >= HINT_ROOM_PX ? null : top - (rack?.top ?? top) + 6,
    );
  }, [text]);
  return (
    <div
      ref={ref}
      className={`move-hint${lift === null ? "" : " above"}`}
      style={lift === null ? undefined : { bottom: `calc(100% + ${lift}px)` }}
      role="status"
    >
      {text && <span className="move-hint-text">{hintWords(text)}</span>}
    </div>
  );
}

export function GameControls({
  canPlay,
  canPass,
  canExchange,
  isLoading,
  isMyTurn,
  waitingForWords = false,
  gameOver,
  canNudge = false,
  nudgeDisabled = false,
  nudgeLabel,
  nudgeTitle,
  waitingLabel = "Waiting for opponent",
  moveHint = null,
  pendingScore,
  scorePop = null,
  onNiceMove,
  onPlayAgain,
  playAgainLabel = "Rematch",
  onPlay,
  onNudge,
  onPass,
  onExchange,
  onClear,
  onShuffle,
}: GameControlsProps) {
  const showNudge = !isMyTurn && !gameOver && canNudge && Boolean(onNudge);

  // Only Shuffle does anything while the other player is up.
  const showTurnTools = isMyTurn && !gameOver;
  const playLabel = waitingForWords
    ? "Loading…"
    : canPlay && pendingScore
      ? `Play +${pendingScore}`
      : "Play Turn";

  return (
    <div className="game-controls">
      <MoveHint text={moveHint} />
      {!gameOver && (
        <ToolButton
          icon={<TbArrowsShuffle aria-hidden="true" />}
          label="Shuffle"
          title="Shuffle tiles in rack"
          onClick={onShuffle}
          disabled={isLoading}
        />
      )}
      {showTurnTools && (
        <ToolButton
          icon={<TbArrowBackUp aria-hidden="true" />}
          label="Clear"
          title="Return tiles to rack"
          onClick={onClear}
          disabled={isLoading}
        />
      )}

      <div className="play-btn-wrap">
        {scorePop && (
          <span key={scorePop.id} className="play-score-pop">
            +{scorePop.points}
          </span>
        )}
        {gameOver && onPlayAgain ? (
          <button
            className="control-btn primary play-btn"
            onClick={onPlayAgain}
          >
            <SwapText text={playAgainLabel} />
          </button>
        ) : showNudge ? (
          <button
            className="control-btn play-btn nudge-btn"
            onClick={onNudge}
            disabled={isLoading || nudgeDisabled}
            title={nudgeTitle ?? "Send a nudge to your opponent"}
          >
            <TbHandFingerRight className="nudge-btn-icon" aria-hidden="true" />
            <SwapText text={nudgeLabel ?? "Nudge opponent"} />
          </button>
        ) : isMyTurn && !gameOver && !isLoading && onNiceMove ? (
          <button
            type="button"
            className="control-btn primary play-btn nice-move-btn"
            onClick={onNiceMove}
          >
            <img src="/assets/bolt.svg" alt="" />
            Nice move!
          </button>
        ) : (
          <button
            className="control-btn primary play-btn"
            onClick={onPlay}
            disabled={!canPlay || isLoading}
          >
            <SwapText
              text={
                isLoading
                  ? "Playing..."
                  : gameOver
                    ? "Game Over"
                    : isMyTurn
                      ? playLabel
                      : waitingLabel
              }
            />
          </button>
        )}
      </div>

      {showTurnTools && (
        <>
          <ToolButton
            icon={<TbReplace aria-hidden="true" />}
            label="Swap"
            title="Swap tiles from rack"
            onClick={onExchange}
            disabled={!canExchange || isLoading}
          />
          <ToolButton
            icon={<TbPlayerTrackNext aria-hidden="true" />}
            label="Pass"
            title="Skip your turn"
            onClick={onPass}
            disabled={!canPass || isLoading}
          />
        </>
      )}
    </div>
  );
}

export default GameControls;
