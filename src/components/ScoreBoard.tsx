import { useEffect, useState } from "react";
import { fetchProfile } from "../nostr/profiles";
import { isComputerPlayerId } from "../practice/practiceStore";
import type { NostrProfile } from "../types/nostr";
import GameActions, { type GameActionsProps } from "./GameActions";
import PlayerProfileModal from "./PlayerProfileModal";
import UserAvatar from "./UserAvatar";
import { TbZoomOut } from "react-icons/tb";
import "./ScoreBoard.css";
import PopNumber from "./motion/PopNumber";

interface Player {
  pubkey: string;
  score: number;
  isActive: boolean;
}

interface ScoreBoardProps extends GameActionsProps {
  player1: Player;
  player2: Player;
  tilesRemaining: number;
  currentUserPubkey: string;
  walletConnected: boolean;
  /** Label shown for the local computer opponent in Practice mode. */
  practiceOpponentLabel?: string;
  practiceOpponentPicture?: string | null;
  onBackToLobby?: () => void;
  /** Number of other active games waiting on your turn. */
  otherWaitingGamesCount?: number;
  /** All open games; 0 shows just the arrow. */
  openGamesCount?: number;
  onZapUser?: (pubkey: string, amount: number, message: string) => void;
  onOpenWalletSettings?: () => void;
  /** Set while the board is zoomed in. */
  onZoomOut?: () => void;
}

function truncatePubkey(pubkey: string): string {
  if (pubkey.length <= 10) return pubkey;
  return `${pubkey.slice(0, 6)}…${pubkey.slice(-4)}`;
}

export function ScoreBoard({
  player1,
  player2,
  tilesRemaining,
  currentUserPubkey,
  walletConnected,
  practiceOpponentLabel,
  practiceOpponentPicture,
  onBackToLobby,
  otherWaitingGamesCount = 0,
  openGamesCount = 0,
  onZapUser,
  onOpenWalletSettings,
  onZoomOut,
  ...actions
}: ScoreBoardProps) {
  const [profiles, setProfiles] = useState<Record<string, NostrProfile | null>>(
    {},
  );
  const [profileModalPubkey, setProfileModalPubkey] = useState<string | null>(
    null,
  );

  useEffect(() => {
    const pubkeys = [player1.pubkey, player2.pubkey].filter(
      (pk) => !isComputerPlayerId(pk),
    );
    let canceled = false;
    pubkeys.forEach(async (pubkey) => {
      try {
        const profile = await fetchProfile(pubkey);
        if (!canceled) {
          setProfiles((prev) => ({ ...prev, [pubkey]: profile }));
        }
      } catch {
        if (!canceled) {
          setProfiles((prev) => ({ ...prev, [pubkey]: null }));
        }
      }
    });
    return () => {
      canceled = true;
    };
  }, [player1.pubkey, player2.pubkey]);

  // Same target as the name.
  const renderAvatar = (pubkey: string) => {
    if (isComputerPlayerId(pubkey)) {
      return (
        <span className="player-avatar-static" aria-hidden="true">
          <UserAvatar src={practiceOpponentPicture} className="player-avatar" />
        </span>
      );
    }
    return (
      <button
        className="player-avatar-btn"
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={() => setProfileModalPubkey(pubkey)}
      >
        <UserAvatar src={profiles[pubkey]?.picture} className="player-avatar" />
      </button>
    );
  };

  const getDisplayName = (pubkey: string) => {
    if (pubkey === currentUserPubkey) return "You";
    if (isComputerPlayerId(pubkey)) return practiceOpponentLabel || "Computer";
    const profile = profiles[pubkey];
    return profile?.displayName || profile?.name || truncatePubkey(pubkey);
  };

  const renderPlayerName = (pubkey: string) => {
    const name = getDisplayName(pubkey);
    if (isComputerPlayerId(pubkey)) {
      return (
        <span className="player-name static" title={name}>
          {name}
        </span>
      );
    }
    return (
      <button
        className="player-name"
        type="button"
        onClick={() => setProfileModalPubkey(pubkey)}
      >
        {name}
      </button>
    );
  };

  const backDetails = [
    openGamesCount > 0 && `${openGamesCount} open`,
    otherWaitingGamesCount > 0 && `${otherWaitingGamesCount} waiting on your turn`,
  ].filter(Boolean);
  const backLabel = backDetails.length > 0 ? `All games (${backDetails.join(", ")})` : "All games";
  const backBadgeText =
    otherWaitingGamesCount > 99 ? "99+" : String(otherWaitingGamesCount);

  return (
    <div className="scoreboard">
      {/* Row 1: a player at each end, scores toward the middle */}
      <div className="scoreboard-scores">
        <div className={`player-score ${player1.isActive ? "active" : ""}`}>
          {renderAvatar(player1.pubkey)}
          {renderPlayerName(player1.pubkey)}
          <PopNumber className="player-points" value={player1.score} />
        </div>

        <div className="tiles-remaining tiles-center" title="Tiles in bag">
          <svg
            className="tiles-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <rect x="3" y="3" width="7" height="7" rx="1" />
            <rect x="14" y="3" width="7" height="7" rx="1" />
            <rect x="3" y="14" width="7" height="7" rx="1" />
            <rect x="14" y="14" width="7" height="7" rx="1" />
          </svg>
          <span className="tiles-count">{tilesRemaining}</span>
        </div>

        <div className={`player-score ${player2.isActive ? "active" : ""}`}>
          <PopNumber className="player-points" value={player2.score} />
          {renderPlayerName(player2.pubkey)}
          {renderAvatar(player2.pubkey)}
        </div>
      </div>

      {/* Row 2: back on the left, the rest on the right */}
      <div className="scoreboard-status-row">
        {onBackToLobby && (
          <button
            className={`back-btn${openGamesCount > 0 ? " with-count" : ""}`}
            onClick={onBackToLobby}
            title={backLabel}
            aria-label={backLabel}
            type="button"
          >
            <svg
              className="action-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="19" y1="12" x2="5" y2="12" />
              <polyline points="12 19 5 12 12 5" />
            </svg>
            {openGamesCount > 0 && (
              <span className="back-games" aria-hidden="true">
                {openGamesCount > 99 ? "99+" : openGamesCount}
              </span>
            )}
            {otherWaitingGamesCount > 0 && (
              <span className="back-turn-badge" aria-hidden="true">
                {backBadgeText}
              </span>
            )}
          </button>
        )}
        <div className="scoreboard-actions">
          {onZoomOut && (
            <button
              className="zoom-out-btn"
              onClick={onZoomOut}
              title="Zoom out"
              aria-label="Zoom out"
              type="button"
            >
              <TbZoomOut className="action-icon" aria-hidden="true" />
            </button>
          )}
          <GameActions {...actions} />
        </div>
      </div>

      {profileModalPubkey && (
        <PlayerProfileModal
          open={!!profileModalPubkey}
          pubkey={profileModalPubkey}
          profile={profiles[profileModalPubkey] ?? null}
          walletConnected={walletConnected}
          onZap={(pubkey, amount, message) => {
            onZapUser?.(pubkey, amount, message);
          }}
          onClose={() => setProfileModalPubkey(null)}
          onOpenWalletSettings={onOpenWalletSettings}
        />
      )}
    </div>
  );
}

export default ScoreBoard;
