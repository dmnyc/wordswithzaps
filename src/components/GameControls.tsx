import type { ReactNode } from "react";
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
  pendingScore?: number;
  scorePop?: { id: number; points: number } | null;
  /** Replaces the play button once the game is over. */
  onPlayAgain?: () => void;
  playAgainLabel?: string;
  playAgainBusy?: boolean;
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
  pendingScore,
  scorePop = null,
  onPlayAgain,
  playAgainLabel = "Rematch",
  playAgainBusy = false,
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
            disabled={playAgainBusy}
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
