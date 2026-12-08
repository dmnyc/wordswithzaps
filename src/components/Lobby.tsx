import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useGame } from "../hooks/useGame";
import {
  getCurrentUser,
  onUserRelaysLoaded,
  subscribeToEvents,
} from "../nostr/client";
import {
  fetchGameThread,
  getCachedGameThread,
  getGameThreadAddress,
  publishShareMessage,
  type GameThreadContext,
  type GameThreadState,
  type ShareMode,
} from "../nostr/share";
import { fetchProfile, normalizePubkey } from "../nostr/profiles";
import { getGameLabel } from "../utils/gameLabel";
import {
  fetchUserGames,
  loadCachedGames,
  saveCachedGames,
  type GameSummary,
} from "../nostr/games";
import { GAME_KIND } from "../types/nostr";
import type { NostrProfile } from "../types/nostr";
import OpponentSearch from "./OpponentSearch";
import { ZTileLoader } from "./ZTileLoader";
import { TbHandFingerRight, TbCircleCheck, TbX } from "react-icons/tb";
import { NudgeModal } from "./NudgeModal";
import UserAvatar from "./UserAvatar";
import { getDecayTier, type DecayInfo } from "../utils/gameDecay";
import { useWallet } from "../hooks/useWallet";
import { isGameDismissed, addDismissedGame } from "../settings/appSettings";
import "./Lobby.css";
import { buildShareLink } from "../utils/shareUrl";

interface LobbyProps {
  onGameStart: (gameId: string, opponentPubkey: string) => void;
  onToast?: (message: string, tone?: "success" | "error" | "info") => void;
  onZapSent?: () => void;
  onOpenWallet?: () => void;
  /** Still restoring the user's saved wallet: show a caption, not the setup prompt. */
  walletChecking?: boolean;
  prefillGameId?: string | null;
  prefillError?: string | null;
}

export function Lobby({
  onGameStart,
  onToast,
  onZapSent,
  onOpenWallet,
  walletChecking = false,
  prefillGameId,
  prefillError,
}: LobbyProps) {
  const [opponentInput, setOpponentInput] = useState("");
  const [selectedOpponent, setSelectedOpponent] = useState<NostrProfile | null>(
    null,
  );
  const [joinGameId, setJoinGameId] = useState("");
  const [joinOpponent, setJoinOpponent] = useState("");
  const [showJoinForm, setShowJoinForm] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [games, setGames] = useState<GameSummary[]>([]);
  const [isLoadingGames, setIsLoadingGames] = useState(false);
  const [showEndedGames, setShowEndedGames] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(10);
  const [profiles, setProfiles] = useState<Record<string, NostrProfile | null>>(
    {},
  );
  const [nudgeTarget, setNudgeTarget] = useState<{
    game: GameSummary;
    decay: DecayInfo;
  } | null>(null);
  const refreshTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isLoadingRef = useRef(false);

  const { createGame } = useGame();
  const { zapUser, state: walletState } = useWallet();
  const isWalletConnected = walletState.connected;
  const user = getCurrentUser();

  useEffect(() => {
    if (prefillGameId && !joinGameId) {
      setJoinGameId(prefillGameId);
      setShowJoinForm(true);
    }
    if (prefillError) {
      setError(prefillError);
    }
  }, [prefillGameId, prefillError, joinGameId]);

  // Load cached games on mount for instant display
  useEffect(() => {
    if (!user?.pubkey) return;
    const cached = loadCachedGames(user.pubkey);
    if (cached.length > 0) {
      setGames(cached);
    }
  }, [user?.pubkey]);

  const loadGames = useCallback(async () => {
    if (!user?.pubkey) return;
    isLoadingRef.current = true;
    setIsLoadingGames(true);
    try {
      const cached = loadCachedGames(user.pubkey);
      const results = await fetchUserGames(user.pubkey, 200, cached);
      setGames(results);
      saveCachedGames(user.pubkey, results);
    } catch (err) {
      console.error("Failed to load games:", err);
    } finally {
      isLoadingRef.current = false;
      setIsLoadingGames(false);
    }
  }, [user?.pubkey]);

  const scheduleRefresh = useCallback(() => {
    // Skip if a load is already in progress
    if (isLoadingRef.current) return;
    if (refreshTimeoutRef.current) return;
    refreshTimeoutRef.current = setTimeout(() => {
      refreshTimeoutRef.current = null;
      loadGames();
    }, 500);
  }, [loadGames]);

  useEffect(() => {
    if (!user?.pubkey) return;

    const filter = {
      kinds: [GAME_KIND],
      "#p": [user.pubkey],
      since: Math.floor(Date.now() / 1000),
    };

    const subscription = subscribeToEvents(filter, () => scheduleRefresh());
    let nip65Sub: { unsubscribe: () => void } | null = null;

    // When the user's NIP-65 read+write relays finish loading after login,
    // widen our live subscription and re-run discovery so invites sitting on
    // NIP-65 inbox relays appear immediately.
    const unsubscribeRelays = onUserRelaysLoaded((loadedPubkey, relays) => {
      if (loadedPubkey !== user.pubkey) return;
      nip65Sub?.unsubscribe();
      nip65Sub = subscribeToEvents(filter, () => scheduleRefresh(), undefined, {
        relayUrls: relays,
      });
      loadGames();
    });

    const intervalId = window.setInterval(() => {
      if (document.hidden) return;
      loadGames();
    }, 180000);

    return () => {
      subscription.unsubscribe();
      nip65Sub?.unsubscribe();
      unsubscribeRelays();
      window.clearInterval(intervalId);
      if (refreshTimeoutRef.current) {
        clearTimeout(refreshTimeoutRef.current);
        refreshTimeoutRef.current = null;
      }
    };
  }, [user?.pubkey, loadGames, scheduleRefresh]);

  useEffect(() => {
    if (!user?.pubkey) return;
    loadGames();
  }, [user?.pubkey, loadGames]);

  const handleOpponentSelect = (profile: NostrProfile) => {
    setSelectedOpponent(profile);
    setError(null);
  };

  const handleCreateGame = useCallback(async () => {
    const pubkey =
      selectedOpponent?.pubkey || normalizePubkey(opponentInput) || "";
    if (!pubkey) {
      setError("Select an opponent or enter a valid npub");
      return;
    }

    if (pubkey === user?.pubkey) {
      setError("Cannot play against yourself");
      return;
    }

    setIsCreating(true);
    setError(null);

    try {
      const gameId = await createGame(pubkey);
      onGameStart(gameId, pubkey);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create game");
    } finally {
      setIsCreating(false);
    }
  }, [opponentInput, selectedOpponent, user?.pubkey, createGame, onGameStart]);

  const handleJoinGame = useCallback(() => {
    if (!joinGameId.trim() || !joinOpponent.trim()) {
      setError("Enter both game ID and opponent");
      return;
    }

    const pubkey = normalizePubkey(joinOpponent);
    if (!pubkey) {
      setError("Invalid opponent pubkey");
      return;
    }

    onGameStart(joinGameId.trim(), pubkey);
  }, [joinGameId, joinOpponent, onGameStart]);

  const getOpponentName = (pubkey: string) => {
    const profile = profiles[pubkey];
    return profile?.displayName || profile?.name || pubkey.slice(0, 8) + "...";
  };

  const getOpponentPicture = (pubkey: string) => profiles[pubkey]?.picture;

  const isMyTurn = (game: GameSummary) => game.activePlayer === user?.pubkey;

  const isGameEnded = (game: GameSummary) =>
    game.status === "completed" ||
    game.status === "abandoned" ||
    game.status === "deleted";

  const filteredGames = useMemo(
    () =>
      showEndedGames
        ? games
        : games.filter(
            (game) => !isGameEnded(game) || !isGameDismissed(game.gameId),
          ),
    [games, showEndedGames],
  );
  const visibleGames = useMemo(
    () => filteredGames.slice(0, visibleLimit),
    [filteredGames, visibleLimit],
  );
  const hasMore = filteredGames.length > visibleLimit;

  // Load profiles only for visible opponents (not all games)
  useEffect(() => {
    if (!user?.pubkey) return;
    const pubkeys = new Set<string>();
    for (const game of visibleGames) {
      if (game.opponentPubkey) {
        pubkeys.add(game.opponentPubkey);
      }
    }

    // Only fetch profiles we don't already have
    const toFetch = Array.from(pubkeys).filter((pk) => !(pk in profiles));
    if (toFetch.length === 0) return;

    let canceled = false;

    const loadProfiles = async () => {
      const results = await Promise.all(
        toFetch.map(async (pubkey) => {
          try {
            return await fetchProfile(pubkey);
          } catch {
            return null;
          }
        }),
      );

      if (canceled) return;

      setProfiles((prev) => {
        const next = { ...prev };
        toFetch.forEach((pubkey, index) => {
          next[pubkey] = results[index];
        });
        return next;
      });
    };

    loadProfiles();

    return () => {
      canceled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.pubkey, visibleGames]);

  // Auto-dismiss ended games after they've been shown once in the lobby,
  // so they're hidden on the next visit unless "Show ended" is toggled.
  useEffect(() => {
    if (showEndedGames) return;
    for (const game of visibleGames) {
      if (isGameEnded(game) && !isGameDismissed(game.gameId)) {
        addDismissedGame(game.gameId);
      }
    }
  }, [visibleGames, showEndedGames]);

  const nudgeGameLink = useMemo(() => {
    if (!nudgeTarget) return "";
    return buildShareLink({
      gameId: nudgeTarget.game.gameId,
      p: user?.pubkey,
    });
  }, [nudgeTarget, user?.pubkey]);

  const nudgeGameContext = useMemo<GameThreadContext | undefined>(() => {
    if (!nudgeTarget) return undefined;
    const game = nudgeTarget.game;
    const playerOne = game.playerOne || game.creatorPubkey || game.players[0];
    if (!game.gameId || !playerOne) return undefined;
    const playerTwo =
      game.playerTwo ||
      game.players.find((p) => p !== playerOne) ||
      game.opponentPubkey;
    return {
      gameId: game.gameId,
      playerOne,
      playerTwo,
    };
  }, [nudgeTarget]);

  const [nudgeGameThread, setNudgeGameThread] =
    useState<GameThreadState | null>(null);
  const [loadingNudgeThread, setLoadingNudgeThread] = useState(false);

  useEffect(() => {
    if (!nudgeGameContext) {
      setNudgeGameThread(null);
      setLoadingNudgeThread(false);
      return;
    }
    let canceled = false;
    setNudgeGameThread(getCachedGameThread(nudgeGameContext.gameId));
    setLoadingNudgeThread(true);
    fetchGameThread(nudgeGameContext)
      .then((found) => {
        if (!canceled) {
          setNudgeGameThread(found);
        }
      })
      .catch(() => {
        // Non-fatal: keep cached thread if any
      })
      .finally(() => {
        if (!canceled) {
          setLoadingNudgeThread(false);
        }
      });
    return () => {
      canceled = true;
    };
  }, [nudgeGameContext]);

  const handleNudgeConfirm = useCallback(
    async (options: {
      zapAmount: number;
      shareMode: ShareMode;
      replyTo?: string;
      publicMessage: string;
      zapComment: string;
    }) => {
      if (!nudgeTarget) return;
      const opponentPubkey =
        nudgeTarget.game.opponentPubkey ||
        nudgeTarget.game.players.find((p) => p !== user?.pubkey) ||
        "";

      const zapPromise =
        options.zapAmount > 0 && isWalletConnected && opponentPubkey
          ? zapUser({
              recipientPubkey: opponentPubkey,
              amountSats: options.zapAmount,
              gameId: nudgeTarget.game.gameId,
              gameAddress: nudgeGameContext
                ? getGameThreadAddress(nudgeGameContext.gameId, nudgeGameContext.playerOne)
                : undefined,
              moveDescription: options.zapComment,
            })
              .then(() => {
                onZapSent?.();
                onToast?.(
                  `Sent ${options.zapAmount} sat${options.zapAmount === 1 ? "" : "s"}!`,
                  "success",
                );
              })
              .catch((err) => {
                const msg = err instanceof Error ? err.message : String(err);
                onToast?.(`Zap failed: ${msg}`, "error");
              })
          : null;

      const hadExistingThread = Boolean(nudgeGameThread);
      const sharePromise =
        options.shareMode !== "none" && opponentPubkey
          ? publishShareMessage({
              text: options.publicMessage,
              shareMode: options.shareMode as Exclude<ShareMode, "none">,
              recipientPubkey: opponentPubkey,
              replyTo: options.replyTo,
              gameContext: nudgeGameContext,
              gameThread: nudgeGameThread,
            })
              .then((result) => {
                const label =
                  options.shareMode === "public-thread"
                    ? hadExistingThread ||
                      (result.thread && result.thread.postCount > 1)
                      ? "Replied in game thread!"
                      : "Started game thread!"
                    : "Shared publicly!";
                onToast?.(label, "success");
              })
              .catch((err) => {
                const msg = err instanceof Error ? err.message : String(err);
                onToast?.(`Share failed: ${msg}`, "error");
              })
          : null;

      // Close modal immediately — zap and share run in the background
      setNudgeTarget(null);

      const promises: Promise<void>[] = [];
      if (zapPromise) promises.push(zapPromise);
      if (sharePromise) promises.push(sharePromise);
      if (promises.length > 0) void Promise.allSettled(promises);
    },
    [
      nudgeTarget,
      nudgeGameContext,
      nudgeGameThread,
      user?.pubkey,
      isWalletConnected,
      zapUser,
      onToast,
      onZapSent,
    ],
  );

  const handleGameClick = (game: GameSummary) => {
    const opponent =
      game.opponentPubkey || game.players.find((p) => p !== user?.pubkey);
    if (opponent) {
      onGameStart(game.gameId, opponent);
    }
  };

  const getScorePreview = (game: GameSummary) => {
    if (game.p1Score === undefined || game.p2Score === undefined) return null;
    const isPlayerOne = (game.playerOne || game.creatorPubkey) === user?.pubkey;
    const myScore = isPlayerOne ? game.p1Score : game.p2Score;
    const opponentScore = isPlayerOne ? game.p2Score : game.p1Score;
    return { myScore, opponentScore };
  };

  return (
    <div className="lobby">
      {error && <div className="lobby-error">{error}</div>}

      {/* New Game (top so it's not buried below long game lists) */}
      <div className="new-game-section">
        <h2>New Game</h2>

        <OpponentSearch
          value={opponentInput}
          onChange={(val) => {
            setOpponentInput(val);
            if (selectedOpponent) setSelectedOpponent(null);
            if (error) setError(null);
          }}
          onSelect={handleOpponentSelect}
        />

        {selectedOpponent && (
          <div className="selected-opponent">
            <UserAvatar
              src={selectedOpponent.picture}
              alt=""
              className="opponent-avatar"
            />
            <div className="selected-opponent-info">
              <div className="selected-opponent-name">
                {selectedOpponent.displayName ||
                  selectedOpponent.name ||
                  "Anonymous"}
              </div>
              {selectedOpponent.nip05 && (
                <div className="selected-opponent-nip05">
                  {selectedOpponent.nip05}
                </div>
              )}
            </div>
            <button
              className="clear-btn"
              onClick={() => {
                setSelectedOpponent(null);
                setOpponentInput("");
              }}
            >
              Clear
            </button>
          </div>
        )}

        <button
          className="create-btn"
          onClick={handleCreateGame}
          disabled={isCreating || (!selectedOpponent && !opponentInput.trim())}
        >
          {isCreating ? "Creating..." : "Create Game"}
        </button>

        {/* Join existing game - collapsed by default */}
        <div className="join-toggle">
          <button
            className="join-toggle-btn"
            onClick={() => setShowJoinForm((prev) => !prev)}
          >
            {showJoinForm ? "Cancel" : "Join existing game →"}
          </button>
        </div>

        {showJoinForm && (
          <div className="join-form">
            <input
              type="text"
              placeholder="Game ID"
              value={joinGameId}
              onChange={(e) => setJoinGameId(e.target.value)}
            />
            <input
              type="text"
              placeholder="Opponent npub or pubkey"
              value={joinOpponent}
              onChange={(e) => setJoinOpponent(e.target.value)}
            />
            <button className="join-btn" onClick={handleJoinGame}>
              Join Game
            </button>
          </div>
        )}
      </div>

      {/* Games List */}
      <div className="games-section">
        <div className="games-header">
          <h2>Your Games</h2>
          <div className="games-header-actions">
            <button
              className="text-btn"
              onClick={loadGames}
              disabled={isLoadingGames}
            >
              {isLoadingGames && games.length > 0 && (
                <svg
                  className="refresh-spinner"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                >
                  <path d="M14 8a6 6 0 1 1-1.5-4" />
                  <path d="M14 2v4h-4" />
                </svg>
              )}
              Refresh
            </button>
            <button
              className={`text-btn ${showEndedGames ? "active" : ""}`}
              onClick={() => setShowEndedGames((prev) => !prev)}
            >
              {showEndedGames ? "Hide ended" : "Show ended"}
            </button>
          </div>
        </div>

        {visibleGames.length === 0 ? (
          <div className="games-empty">
            {isLoadingGames && games.length === 0 ? (
              <ZTileLoader />
            ) : games.length === 0 ? (
              "No games yet"
            ) : (
              "No active games"
            )}
          </div>
        ) : (
          <div className={`games-list ${isLoadingGames ? "loading" : ""}`}>
            {visibleGames.map((game) => {
              const opponentPubkey =
                game.opponentPubkey ||
                game.players.find((p) => p !== user?.pubkey) ||
                "";
              const ended = isGameEnded(game);
              const dismissed = ended && isGameDismissed(game.gameId);
              const myTurn = isMyTurn(game);
              const scorePreview = getScorePreview(game);
              const decay =
                !myTurn && !ended ? getDecayTier(game.updatedAt) : null;

              return (
                <div
                  key={game.gameId}
                  className={`game-card ${ended && dismissed ? "ended" : ""} ${ended && !dismissed && game.status === "completed" ? "completed" : ""} ${ended && !dismissed && game.status !== "completed" ? "forfeited" : ""} ${myTurn && !ended ? "my-turn" : ""} ${decay && decay.tier !== "fresh" ? `decay-${decay.tier}` : ""}`}
                  onClick={() => handleGameClick(game)}
                >
                  <div className="opponent-avatar-wrapper">
                    <UserAvatar
                      src={
                        opponentPubkey
                          ? getOpponentPicture(opponentPubkey)
                          : undefined
                      }
                      alt=""
                      className="opponent-avatar"
                    />
                  </div>

                  <div className="game-info">
                    <div className="game-top-row">
                      <span className="opponent-name">
                        {opponentPubkey
                          ? getOpponentName(opponentPubkey)
                          : "Unknown"}
                      </span>
                      {!ended && (
                        <span
                          className={`turn-badge ${myTurn ? "your-turn" : decay ? decay.tier : "their-turn"}`}
                        >
                          {myTurn ? "Your turn" : (decay?.label ?? "Waiting")}
                        </span>
                      )}
                    </div>
                    <div className="game-subtext">
                      <span className="game-name">
                        {getGameLabel(game.gameId)}
                      </span>
                      {scorePreview && (
                        <span className="game-score">
                          {scorePreview.myScore} – {scorePreview.opponentScore}
                        </span>
                      )}
                    </div>
                  </div>

                  {!ended && decay && decay.tier !== "fresh" && (
                    <button
                      className="nudge-icon-btn"
                      title="Send a nudge"
                      onClick={(e) => {
                        e.stopPropagation();
                        setNudgeTarget({ game, decay });
                      }}
                    >
                      <TbHandFingerRight className="nudge-icon" />
                    </button>
                  )}

                  {ended && game.status === "completed" && (
                    <div className="completed-icon-btn">
                      <TbCircleCheck className="completed-icon" />
                    </div>
                  )}

                  {ended &&
                    (game.status === "abandoned" ||
                      game.status === "deleted") && (
                      <div className="forfeited-icon-btn">
                        <TbX className="forfeited-icon" />
                      </div>
                    )}
                </div>
              );
            })}
            {hasMore && (
              <button
                className="show-more-btn"
                onClick={() => setVisibleLimit((prev) => prev + 10)}
              >
                Show more ({filteredGames.length - visibleLimit} remaining)
              </button>
            )}
          </div>
        )}
      </div>

      {/* While a returning user's wallet is restoring, say so quietly instead
          of asking them to set one up. */}
      {!isWalletConnected && walletChecking && (
        <p className="wallet-checking" role="status">
          <svg viewBox="0 0 24 24" fill="currentColor" width="12" height="12" aria-hidden="true">
            <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
          </svg>
          Looking for your wallet…
        </p>
      )}

      {/* Wallet setup prompt once no wallet was found (Spark, NWC, or
          Bitcoin Connect; isWalletConnected covers all of them). */}
      {!isWalletConnected && !walletChecking && onOpenWallet && (
        <div className="wallet-prompt">
          <p className="wallet-prompt-title">Words With Zaps is better with zaps!</p>
          <p className="wallet-prompt-desc">Connect a wallet for the full experience.</p>
          <button className="wallet-prompt-btn" onClick={onOpenWallet}>
            <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18" aria-hidden="true">
              <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
            </svg>
            Set Up Wallet
          </button>
        </div>
      )}

      {nudgeTarget && (
        <NudgeModal
          open={!!nudgeTarget}
          opponentName={getOpponentName(
            nudgeTarget.game.opponentPubkey ||
              nudgeTarget.game.players.find((p) => p !== user?.pubkey) ||
              "",
          )}
          opponentPubkey={
            nudgeTarget.game.opponentPubkey ||
            nudgeTarget.game.players.find((p) => p !== user?.pubkey) ||
            ""
          }
          gameId={nudgeTarget.game.gameId}
          gameLink={nudgeGameLink}
          updatedAt={nudgeTarget.game.updatedAt}
          decay={nudgeTarget.decay}
          walletConnected={isWalletConnected}
          gameThread={nudgeGameThread}
          loadingThread={loadingNudgeThread}
          onZap={zapUser}
          onConfirm={handleNudgeConfirm}
          onClose={() => setNudgeTarget(null)}
        />
      )}
    </div>
  );
}

export default Lobby;
