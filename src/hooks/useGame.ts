import { useState, useEffect, useCallback, useRef } from "react";
import type { GameState, TilePlacement, ValidationResult } from "../types/game";
import type { DecryptedGameEvent } from "../types/nostr";
import { GameEngine } from "../engine/GameEngine";
import { TILE_DISTRIBUTION, RACK_SIZE } from "../engine/constants";
import { NostrSync } from "../nostr/NostrSync";
import { compareGameStates } from "../nostr/gameStates";
import { getCurrentUser } from "../nostr/client";
import {
  loadCachedGames,
  optimisticMovePlayed,
  optimisticGameStatusUpdated,
} from "../nostr/games";
import {
  repairUncreditedBonusWords,
  type CreditedBonusWord,
} from "../utils/moveHistory";
import { askToNotify, notifyTurn } from "../utils/turnNotice";
import {
  bothRacksDrawn,
  loadLocalRack,
  noRackDrawn,
  rackChanges,
  rackFor,
  sameRack,
  saveLocalRack,
  takeOpeningTiles,
  type SavedRack,
} from "../utils/savedRack";

/** A turn is only sent from a game checked this recently. */
const FRESH_MS = 45_000;
/** How long that check may hold up a turn. */
const CHECK_WAIT_MS = 5000;
/** The other device's rack may land a moment after its move. */
const RACK_RETRY_MS = 1500;

const OUT_OF_DATE = "This game moved on somewhere else. You're up to date now.";
const NO_RACK = "Your tiles haven't loaded yet.";

// Every tenth backup poll (about every 5 minutes) looks on every relay we know,
// not just the game's own.
const WIDE_POLL_EVERY = 10;

/** It was this player's turn, and now that turn is over. */
export function turnGone(before: GameState, after: GameState, player: string): boolean {
  return (
    before.meta.status === "active" &&
    before.turn.activePlayer === player &&
    (after.turn.index > before.turn.index || after.meta.status !== "active")
  );
}

export interface UseGameReturn {
  gameState: GameState | null;
  playerRack: string[];
  isMyTurn: boolean;
  isLoading: boolean;
  error: string | null;
  lastEventId: string | null;
  /** The player's tiles couldn't be loaded: no turns until they are. */
  rackMissing: boolean;

  // Actions
  createGame: (opponentPubkey: string) => Promise<string>;
  loadGame: (gameId: string, opponentPubkey: string) => Promise<void>;
  makeMove: (placements: TilePlacement[]) => Promise<ValidationResult>;
  pass: () => Promise<void>;
  /** Spend the turn on a hint: a square lights up when it comes back. */
  askForHint: () => Promise<void>;
  exchange: (tiles: string[]) => Promise<void>;
  resign: () => Promise<void>;
  declareAbandoned: () => Promise<void>;
  deleteGame: () => Promise<void>;

  // Validation
  validateMove: (placements: TilePlacement[]) => ValidationResult;

  // Dev tools
  repairRack: () => Promise<string[]>;
  repairBonusWords: () => Promise<CreditedBonusWord[]>;
}

interface UseGameOptions {
  /** Our turn went by without us here: whatever was being set up for it is stale. */
  onTurnGone?: () => void;
}

export function useGame({ onTurnGone }: UseGameOptions = {}): UseGameReturn {
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [playerRack, setPlayerRack] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastEventId, setLastEventId] = useState<string | null>(null);
  const [rackMissing, setRackMissing] = useState(false);

  const syncRef = useRef<NostrSync | null>(null);
  const gameIdRef = useRef<string | null>(null);
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const prevIsMyTurnRef = useRef<boolean | null>(null);
  const gameStateRef = useRef<GameState | null>(null);
  const lastEventIdRef = useRef<string | null>(null);
  // Each loadGame call gets a number; a load that's been superseded (another
  // load started, or the view unmounted) stops before it subscribes or polls.
  const loadSeqRef = useRef(0);
  /** Looks for a later state now, and shows it. */
  const checkRef = useRef<((wide?: boolean) => Promise<void>) | null>(null);
  const checkedAtRef = useRef(0);
  const visibilityRef = useRef<(() => void) | null>(null);
  // The rack was put right but not saved yet.
  const rackUnsavedRef = useRef(false);

  const onTurnGoneRef = useRef(onTurnGone);
  onTurnGoneRef.current = onTurnGone;

  const user = getCurrentUser();
  const myPubkey = user?.pubkey || "";

  const isMyTurn = gameState?.turn.activePlayer === myPubkey;

  /** Put a state on screen. The refs change at once, for whatever arrives next. */
  const show = useCallback((state: GameState, eventId: string) => {
    gameStateRef.current = state;
    lastEventIdRef.current = eventId;
    setGameState(state);
    setLastEventId(eventId);
    if (state.meta.status !== "active") {
      saveLocalRack(state.meta.gameId, getCurrentUser()?.pubkey ?? "", null);
    }
  }, []);

  const showRack = useCallback((rack: string[] | null) => {
    setPlayerRack(rack ?? []);
    setRackMissing(rack === null);
  }, []);

  const deriveOpponentRack = useCallback(
    (state: GameState, myRack: string[]): string[] => {
      const counts: Record<string, number> = { ...TILE_DISTRIBUTION };
      const consume = (tile: string) => {
        const key = tile.toUpperCase();
        if (counts[key] === undefined) return;
        counts[key] = Math.max(0, counts[key] - 1);
      };

      for (const tile of state.tileBag) {
        consume(tile);
      }

      for (const tile of myRack) {
        consume(tile);
      }

      for (const value of Object.values(state.board)) {
        if (!value) continue;
        if (typeof value === "string") {
          consume(value === "BLANK" ? "BLANK" : value);
        } else {
          consume(value.isBlank ? "BLANK" : value.letter);
        }
      }

      const opponentRack: string[] = [];
      for (const [letter, count] of Object.entries(counts)) {
        for (let i = 0; i < count; i += 1) {
          opponentRack.push(letter);
        }
      }
      return opponentRack;
    },
    [],
  );

  // Request notification permission on mount
  useEffect(() => {
    askToNotify();
  }, []);

  // Send browser notification when it becomes your turn
  useEffect(() => {
    if (prevIsMyTurnRef.current === false && isMyTurn === true) {
      // It just became our turn - always notify
      notifyTurn();
    }
    prevIsMyTurnRef.current = isMyTurn;
  }, [isMyTurn]);

  /** The rack that goes with a state, from the relays or this device. */
  const findRack = useCallback(
    async (sync: NostrSync, state: GameState, first?: SavedRack | null) => {
      const local = loadLocalRack(state.meta.gameId, myPubkey);
      const pick = (saved: SavedRack | null) => rackFor(state, myPubkey, [saved, local]);
      const found = pick(
        first !== undefined ? first : await sync.fetchPlayerRack().catch(() => null),
      );
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, RACK_RETRY_MS));
      return pick(await sync.fetchPlayerRack({ wide: true }).catch(() => null));
    },
    [myPubkey],
  );

  /** Take player two's opening tiles out of the bag when that didn't happen. */
  const settleOpening = useCallback(
    async (sync: NostrSync, state: GameState, eventId: string, rack: string[]) => {
      const settled = takeOpeningTiles(state, myPubkey, rack);
      if (!settled) return { state, eventId, rack };
      if (settled.changed) {
        rackUnsavedRef.current = true;
        await sync
          .savePlayerRack({ rack: settled.rack, movedAt: 0 })
          .then(() => {
            rackUnsavedRef.current = false;
          })
          .catch((err) => console.warn("Opening tiles not saved:", err));
      }
      let newEventId = eventId;
      // The other player is about to draw from this bag, so tell them. When it's
      // our turn, our move carries it.
      if (state.turn.activePlayer !== myPubkey) {
        newEventId = await sync.publishGameState(settled.state, eventId).catch((err) => {
          console.warn("Opening tiles not taken from the bag yet:", err);
          return eventId;
        });
      }
      return { state: settled.state, eventId: newEventId, rack: settled.rack };
    },
    [myPubkey],
  );

  /** Show a later state, and the rack that goes with it if that changed too. */
  const adopt = useCallback(
    async (sync: NostrSync, event: DecryptedGameEvent) => {
      const before = gameStateRef.current;
      const { state } = event;
      show(state, event.event.id);
      if (before && turnGone(before, state, myPubkey)) onTurnGoneRef.current?.();
      const isStillShown = () =>
        syncRef.current === sync && lastEventIdRef.current === event.event.id;
      if (!before || !sameRack(before, state, myPubkey)) {
        // Our own turn, played on another device.
        const rack = await findRack(sync, state);
        if (!isStillShown()) return;
        showRack(rack);
      } else if (
        myPubkey === state.meta.playerTwo &&
        !bothRacksDrawn(state) &&
        rackChanges(state, myPubkey).count === 0
      ) {
        const rack = await findRack(sync, state);
        if (!rack || !isStillShown()) return;
        const settled = await settleOpening(sync, state, event.event.id, rack);
        if (!isStillShown()) return;
        show(settled.state, settled.eventId);
        showRack(settled.rack);
      }
    },
    [myPubkey, show, showRack, findRack, settleOpening],
  );

  // Handle incoming game updates
  const handleGameUpdate = useCallback(
    (event: DecryptedGameEvent) => {
      const sync = syncRef.current;
      if (!sync) return;
      // Validate the update
      const currentState = gameStateRef.current;
      const currentEventId = lastEventIdRef.current;
      if (currentState && currentEventId) {
        if (event.event.id === currentEventId) return;
        const validation = sync.validateStateUpdate(currentState, event, currentEventId);
        if (!validation.valid) {
          // It may follow a turn this tab missed: look at everything there is.
          if (event.state.turn.index > currentState.turn.index) void checkRef.current?.();
          else console.warn("Invalid state update:", validation.error);
          return;
        }
      }
      void adopt(sync, event);
    },
    [adopt],
  );

  const stopUpdates = useCallback(() => {
    syncRef.current?.stopSubscription();
    checkRef.current = null;
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
    if (visibilityRef.current) {
      document.removeEventListener("visibilitychange", visibilityRef.current);
      visibilityRef.current = null;
    }
  }, []);

  /** Listen for moves, and check for missed ones on a timer and on coming back. */
  const startUpdates = useCallback(
    (sync: NostrSync) => {
      stopUpdates();
      sync.subscribeToGameUpdates(handleGameUpdate, (err) => setError(err.message), {
        heartbeatMs: 45000,
      });

      const check = async (wide = false): Promise<void> => {
        if (syncRef.current !== sync) return;
        // Nothing comes after the end.
        if (gameStateRef.current && gameStateRef.current.meta.status !== "active") return;
        try {
          const polled = await sync.fetchLatestGameState({ wide });
          const current = gameStateRef.current;
          if (syncRef.current !== sync || !polled) return;
          checkedAtRef.current = Date.now();
          if (polled.event.id === lastEventIdRef.current) return;
          // Never go back a turn when the relay with the latest one drops out. A
          // date alone doesn't make the same turn newer.
          const later =
            !current ||
            compareGameStates(
              { state: polled.state, createdAt: 0 },
              { state: current, createdAt: 0 },
            ) > 0;
          if (!later) return;
          await adopt(sync, polled);
        } catch (err) {
          console.warn("Polling error:", err);
        }
      };
      checkRef.current = check;

      let polls = 0;
      pollIntervalRef.current = setInterval(() => {
        if (document.hidden) return;
        polls += 1;
        void check(polls % WIDE_POLL_EVERY === 0);
      }, 30000);
      visibilityRef.current = () => {
        if (!document.hidden) void check();
      };
      document.addEventListener("visibilitychange", visibilityRef.current);
    },
    [adopt, handleGameUpdate, stopUpdates],
  );

  /**
   * Before a turn goes out: a tab that slept, or lost its relays, could be
   * behind, and its turn would replace later ones.
   */
  const makeSureCurrent = useCallback(async (eventId: string | null) => {
    if (Date.now() - checkedAtRef.current >= FRESH_MS) {
      await Promise.race([
        checkRef.current?.(),
        new Promise((resolve) => setTimeout(resolve, CHECK_WAIT_MS)),
      ]);
    }
    if (lastEventIdRef.current !== eventId) throw new Error(OUT_OF_DATE);
  }, []);

  /** Publish a turn. After a failure, look again: a relay may have it anyway. */
  const publishTurn = useCallback(async (state: GameState): Promise<string> => {
    try {
      return await syncRef.current!.publishGameState(state, lastEventIdRef.current || "");
    } catch (err) {
      checkedAtRef.current = 0;
      throw err;
    }
  }, []);

  /**
   * Save the rack a turn leads to, before the turn itself. If this fails the
   * turn isn't sent, so played tiles can't come back.
   */
  const saveRackFor = useCallback(
    async (before: GameState, after: GameState, rack: string[], newRack: string[]) => {
      try {
        await syncRef.current!.savePlayerRack({
          rack: newRack,
          movedAt: rackChanges(after, myPubkey).last,
          previous: { rack, movedAt: rackChanges(before, myPubkey).last },
        });
        rackUnsavedRef.current = false;
      } catch (err) {
        console.error("Rack not saved, so the turn wasn't sent:", err);
        const reason = err instanceof Error ? err.message : "";
        throw new Error(`Turn not sent. Try again.${/signer/i.test(reason) ? ` ${reason}` : ""}`);
      }
    },
    [myPubkey],
  );

  // Create a new game (draws Player 1's rack before publishing once)
  const createGame = useCallback(
    async (opponentPubkey: string): Promise<string> => {
      if (!myPubkey) {
        throw new Error("Must be logged in to create a game");
      }

      setIsLoading(true);
      setError(null);

      try {
        // Stop any existing sync before creating a new game
        stopUpdates();

        const { gameId, state, playerOneRack, eventId } =
          await NostrSync.createGame(myPubkey, opponentPubkey);

        // Set up sync for live updates
        syncRef.current = new NostrSync(gameId, opponentPubkey);
        gameIdRef.current = gameId;

        show(state, eventId);
        showRack(playerOneRack);
        startUpdates(syncRef.current);

        return gameId;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to create game";
        setError(message);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [myPubkey, show, showRack, startUpdates, stopUpdates],
  );

  // Load an existing game
  const loadGame = useCallback(
    async (gameId: string, opponentPubkey: string) => {
      if (!myPubkey) {
        throw new Error("Must be logged in to load a game");
      }

      setIsLoading(true);
      setError(null);

      // Tear down any previous subscription/poller before switching games
      stopUpdates();

      // Refreshing the game on screen: it stays if this fails or finds less.
      const isRefresh = gameStateRef.current?.meta.gameId === gameId;
      const seq = ++loadSeqRef.current;
      const isCurrent = () => seq === loadSeqRef.current;

      try {
        // Set up sync
        const sync = new NostrSync(gameId, opponentPubkey);
        syncRef.current = sync;
        gameIdRef.current = gameId;

        // Fetch the game state and this player's rack at the same time.
        const [found, firstRack] = await Promise.all([
          sync.fetchLatestGameState(),
          sync.fetchPlayerRack().then(
            (rack) => ({ rack, unreadable: false }),
            () => ({ rack: null, unreadable: true }),
          ),
        ]);
        if (!isCurrent()) return;
        let latest = found;
        if (!latest) {
          throw new Error("Game not found");
        }
        // The lobby looks on more relays. If it has seen a later turn, find it.
        const lobbyTurn = loadCachedGames(myPubkey).find(
          (g) => g.gameId === gameId,
        )?.turnIndex;
        if (lobbyTurn != null && lobbyTurn > latest.state.turn.index) {
          const wider = await sync
            .fetchLatestGameState({ wide: true })
            .catch(() => null);
          if (!isCurrent()) return;
          if (wider && wider.state.turn.index > latest.state.turn.index) {
            latest = wider;
          }
        }

        checkedAtRef.current = Date.now();

        let updatedState = latest.state;
        let activeEventId = latest.event.id;
        const onScreen = isRefresh ? gameStateRef.current : null;
        if (
          onScreen &&
          lastEventIdRef.current &&
          compareGameStates(
            { state: onScreen, createdAt: 0 },
            { state: updatedState, createdAt: 0 },
          ) > 0
        ) {
          updatedState = onScreen;
          activeEventId = lastEventIdRef.current;
        }

        const isActive = updatedState.meta.status === "active";
        const drawLockKey = `wwz_drew_initial_${gameId}_${myPubkey}`;
        // Tiles are only drawn when there's no rack at all. One that's there but
        // can't be read is a reason to stop, not to draw another.
        const canDraw =
          isActive &&
          !firstRack.rack &&
          !firstRack.unreadable &&
          !loadLocalRack(gameId, myPubkey) &&
          localStorage.getItem(drawLockKey) !== "true" &&
          rackChanges(updatedState, myPubkey).count === 0 &&
          (myPubkey === updatedState.meta.playerTwo
            ? !bothRacksDrawn(updatedState)
            : noRackDrawn(updatedState));

        let rack: string[] | null;
        if (canDraw) {
          // Look for the rack once more before drawing, so a player returning on
          // another device doesn't draw a second rack.
          await new Promise((resolve) => setTimeout(resolve, 1000));
          const saved = await sync.fetchPlayerRack({ wide: true });
          if (!isCurrent()) return;
          rack = saved && rackFor(updatedState, myPubkey, [saved]);
          if (!saved) {
            const [drawn, remainingBag] = GameEngine.drawInitialRack(updatedState.tileBag);
            await sync.savePlayerRack({ rack: drawn, movedAt: 0 });
            localStorage.setItem(drawLockKey, "true");
            rack = drawn;
            if (myPubkey === updatedState.meta.playerOne) {
              const nextState = { ...updatedState, tileBag: remainingBag };
              activeEventId = await sync.publishGameState(nextState, activeEventId);
              updatedState = nextState;
            }
          }
        } else {
          rack = isActive
            ? await findRack(sync, updatedState, firstRack.rack)
            : (firstRack.rack?.rack ?? []);
        }
        if (!isCurrent()) return;
        if (rack) {
          const settled = await settleOpening(sync, updatedState, activeEventId, rack);
          if (!isCurrent()) return;
          ({ state: updatedState, eventId: activeEventId, rack } = settled);
        }

        show(updatedState, activeEventId);
        showRack(rack);
        startUpdates(sync);

        // The game is on screen; now make sure no other relay has a later move
        // or a newer rack.
        void checkRef.current?.(true);
        void sync
          .fetchPlayerRack({ wide: true, newerOnly: true })
          .then((newer) => {
            const state = gameStateRef.current;
            if (syncRef.current !== sync || !newer || !state) return;
            const found = rackFor(state, myPubkey, [newer]);
            if (found && takeOpeningTiles(state, myPubkey, found) === null) showRack(found);
          })
          .catch(() => {});
      } catch (err) {
        if (!isCurrent()) return;
        // Still on screen from before: keep listening for moves.
        if (isRefresh && syncRef.current) startUpdates(syncRef.current);
        const message =
          err instanceof Error ? err.message : "Failed to load game";
        setError(message);
        throw err;
      } finally {
        if (isCurrent()) setIsLoading(false);
      }
    },
    [myPubkey, show, showRack, startUpdates, stopUpdates, findRack, settleOpening],
  );

  // Validate a potential move
  const validateMoveAction = useCallback(
    (placements: TilePlacement[]): ValidationResult => {
      if (!gameState) {
        return { valid: false, error: "No game loaded" };
      }

      return GameEngine.validateMove(gameState, placements, playerRack);
    },
    [gameState, playerRack],
  );

  // Make a move
  const makeMove = useCallback(
    async (placements: TilePlacement[]): Promise<ValidationResult> => {
      if (!gameState || !syncRef.current || !myPubkey) {
        return { valid: false, error: "Game not ready" };
      }

      if (!isMyTurn) {
        return { valid: false, error: "Not your turn" };
      }

      const validation = validateMoveAction(placements);
      if (!validation.valid) {
        return validation;
      }

      setIsLoading(true);
      setError(null);

      try {
        await makeSureCurrent(lastEventId);

        // Apply the move
        const {
          state: newState,
          move,
          tilesDrawn,
        } = GameEngine.applyMove(
          gameState,
          placements,
          myPubkey,
          lastEventId || "",
        );

        // Update rack: remove used tiles, add drawn tiles
        const newRack = [...playerRack];
        for (const p of placements) {
          const tileToRemove = p.isBlank ? "BLANK" : p.letter;
          const idx = newRack.indexOf(tileToRemove);
          if (idx !== -1) {
            newRack.splice(idx, 1);
          }
        }
        newRack.push(...tilesDrawn);

        const opponentRack = deriveOpponentRack(newState, newRack);
        const p1Rack =
          myPubkey === newState.meta.playerOne ? newRack : opponentRack;
        const p2Rack =
          myPubkey === newState.meta.playerTwo ? newRack : opponentRack;
        const didGoOut = newRack.length === 0;
        const finalState =
          didGoOut || GameEngine.isGameOver(newState, p1Rack, p2Rack)
            ? GameEngine.endGame(newState, p1Rack, p2Rack)
            : newState;

        await saveRackFor(gameState, finalState, playerRack, newRack);
        const eventId = await publishTurn(finalState);

        // Game state confirmed on relay(s). Update local state.
        show(finalState, eventId);
        showRack(newRack);

        // Optimistically update lobby cache
        const opponent =
          gameState.meta.playerOne === myPubkey
            ? gameState.meta.playerTwo
            : gameState.meta.playerOne;
        optimisticMovePlayed(
          myPubkey,
          gameIdRef.current!,
          opponent,
          {
            p1Score: finalState.scoring.p1Score,
            p2Score: finalState.scoring.p2Score,
          },
          finalState.meta.status,
        );

        return {
          valid: true,
          words: validation.words,
          score: move.score,
        };
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to make move";
        setError(message);
        return { valid: false, error: message };
      } finally {
        setIsLoading(false);
      }
    },
    [
      gameState,
      myPubkey,
      isMyTurn,
      lastEventId,
      playerRack,
      deriveOpponentRack,
      validateMoveAction,
      makeSureCurrent,
      saveRackFor,
      publishTurn,
      show,
      showRack,
    ],
  );

  // Pass the turn, or spend it on a hint
  const skipTurn = useCallback(async (kind: "pass" | "hint") => {
    if (!gameState || !syncRef.current || !myPubkey) {
      throw new Error("Game not ready");
    }

    if (!isMyTurn) {
      throw new Error("Not your turn");
    }
    // The last pass settles the scores, which takes the real tiles.
    if (rackMissing) throw new Error(NO_RACK);

    setIsLoading(true);
    setError(null);

    try {
      await makeSureCurrent(lastEventId);
      if (rackUnsavedRef.current) {
        await saveRackFor(gameState, gameState, playerRack, playerRack);
      }
      const apply = kind === "hint" ? "applyHint" : "applyPass";
      const newState = GameEngine[apply](gameState, myPubkey, lastEventId || "");
      const opponentRack = deriveOpponentRack(newState, playerRack);
      const p1Rack =
        myPubkey === newState.meta.playerOne ? playerRack : opponentRack;
      const p2Rack =
        myPubkey === newState.meta.playerTwo ? playerRack : opponentRack;
      const finalState = GameEngine.isGameOver(newState, p1Rack, p2Rack)
        ? GameEngine.endGame(newState, p1Rack, p2Rack)
        : newState;
      const eventId = await publishTurn(finalState);

      show(finalState, eventId);

      // Optimistically update lobby cache
      const opponent =
        gameState.meta.playerOne === myPubkey
          ? gameState.meta.playerTwo
          : gameState.meta.playerOne;
      optimisticMovePlayed(
        myPubkey,
        gameIdRef.current!,
        opponent,
        {
          p1Score: finalState.scoring.p1Score,
          p2Score: finalState.scoring.p2Score,
        },
        finalState.meta.status,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Turn not sent. Try again.";
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, [
    gameState,
    myPubkey,
    isMyTurn,
    lastEventId,
    playerRack,
    rackMissing,
    deriveOpponentRack,
    makeSureCurrent,
    saveRackFor,
    publishTurn,
    show,
  ]);

  const pass = useCallback(() => skipTurn("pass"), [skipTurn]);
  const askForHint = useCallback(() => skipTurn("hint"), [skipTurn]);

  // Exchange tiles
  const exchange = useCallback(
    async (tiles: string[]) => {
      if (!gameState || !syncRef.current || !myPubkey) {
        throw new Error("Game not ready");
      }

      if (!isMyTurn) {
        throw new Error("Not your turn");
      }

      setIsLoading(true);
      setError(null);

      try {
        await makeSureCurrent(lastEventId);
        const { state: newState, newTiles } = GameEngine.exchangeTiles(
          gameState,
          tiles,
          playerRack,
          myPubkey,
          lastEventId || "",
        );

        // Update rack — remove exchanged tiles one-at-a-time to handle duplicates
        const newRack = [...playerRack];
        for (const t of tiles) {
          const idx = newRack.indexOf(t);
          if (idx !== -1) newRack.splice(idx, 1);
        }
        newRack.push(...newTiles);

        await saveRackFor(gameState, newState, playerRack, newRack);
        const eventId = await publishTurn(newState);

        // Game state confirmed on relay(s). Update local state.
        show(newState, eventId);
        showRack(newRack);

        // Optimistically update lobby cache
        const opponent =
          gameState.meta.playerOne === myPubkey
            ? gameState.meta.playerTwo
            : gameState.meta.playerOne;
        optimisticMovePlayed(myPubkey, gameIdRef.current!, opponent, {
          p1Score: newState.scoring.p1Score,
          p2Score: newState.scoring.p2Score,
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to exchange";
        setError(message);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [
      gameState,
      myPubkey,
      isMyTurn,
      lastEventId,
      playerRack,
      makeSureCurrent,
      saveRackFor,
      publishTurn,
      show,
      showRack,
    ],
  );

  // Resign
  const resign = useCallback(async () => {
    if (!gameState || !syncRef.current || !myPubkey) {
      throw new Error("Game not ready");
    }

    setIsLoading(true);
    setError(null);

    try {
      await makeSureCurrent(lastEventId);
      const newState = GameEngine.abandonGame(gameState, myPubkey);
      const eventId = await publishTurn(newState);

      show(newState, eventId);
      optimisticGameStatusUpdated(myPubkey, gameIdRef.current!, "abandoned");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to resign";
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, [gameState, myPubkey, lastEventId, makeSureCurrent, publishTurn, show]);

  // Declare abandoned (opponent idle 14+ days, no winner)
  const declareAbandoned = useCallback(async () => {
    if (!gameState || !syncRef.current || !myPubkey) {
      throw new Error("Game not ready");
    }

    setIsLoading(true);
    setError(null);

    try {
      await makeSureCurrent(lastEventId);
      const newState = GameEngine.declareAbandoned(gameState, myPubkey);
      const eventId = await publishTurn(newState);

      show(newState, eventId);
      optimisticGameStatusUpdated(myPubkey, gameIdRef.current!, "abandoned");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to declare abandoned";
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, [gameState, myPubkey, lastEventId, makeSureCurrent, publishTurn, show]);

  // Delete game (creator only)
  const deleteGame = useCallback(async () => {
    if (!gameState || !syncRef.current || !myPubkey) {
      throw new Error("Game not ready");
    }

    if (gameState.meta.playerOne !== myPubkey) {
      throw new Error("Only the game creator can delete this game");
    }

    setIsLoading(true);
    setError(null);

    try {
      await makeSureCurrent(lastEventId);
      const newState = GameEngine.deleteGame(gameState, myPubkey);
      const eventId = await publishTurn(newState);
      // Best-effort deletion notice for creator's events
      try {
        await syncRef.current.publishDeletionForGame(
          `Deleted Words With Zaps game ${gameState.meta.gameId}`,
        );
      } catch (err) {
        console.warn("Failed to publish deletion event:", err);
      }

      show(newState, eventId);
      optimisticGameStatusUpdated(myPubkey, gameIdRef.current!, "deleted", {
        deletedBy: myPubkey,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to delete";
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, [gameState, myPubkey, lastEventId, makeSureCurrent, publishTurn, show]);

  // Cleanup subscription and polling on unmount
  useEffect(() => {
    return () => {
      // Invalidate any load still in flight so it doesn't subscribe afterwards.
      loadSeqRef.current++;
      stopUpdates();
    };
  }, [stopUpdates]);

  // Dev: repair rack by drawing missing tiles from the bag
  const repairRack = useCallback(async (): Promise<string[]> => {
    if (!gameState || !syncRef.current || !lastEventIdRef.current) {
      throw new Error("Game not ready");
    }

    const missing = RACK_SIZE - playerRack.length;
    if (missing <= 0) {
      return playerRack;
    }

    // Draw the missing tiles from the bag
    const [drawn, remainingBag] = GameEngine.drawTiles(
      gameState.tileBag,
      missing,
    );

    const repairedRack = [...playerRack, ...drawn];
    const repairedState = { ...gameState, tileBag: remainingBag };

    // Publish corrected game state with reduced bag
    const eventId = await syncRef.current.publishGameState(
      repairedState,
      lastEventIdRef.current,
    );

    // Save repaired rack
    await syncRef.current.savePlayerRack({
      rack: repairedRack,
      movedAt: rackChanges(repairedState, myPubkey).last,
    });

    show(repairedState, eventId);
    showRack(repairedRack);

    return repairedRack;
  }, [gameState, playerRack, myPubkey, show, showRack]);

  // Dev: retroactively credit any uncredited Bitcoin/Nostr bonus words in history
  const repairBonusWords = useCallback(async (): Promise<
    CreditedBonusWord[]
  > => {
    if (!gameState || !syncRef.current || !lastEventIdRef.current) {
      throw new Error("Game not ready");
    }

    const { state: repairedState, credited } =
      repairUncreditedBonusWords(gameState);
    if (credited.length === 0) {
      return [];
    }

    const eventId = await syncRef.current.publishGameState(
      repairedState,
      lastEventIdRef.current,
    );

    show(repairedState, eventId);

    return credited;
  }, [gameState, show]);

  return {
    gameState,
    playerRack,
    isMyTurn,
    isLoading,
    error,
    lastEventId,
    rackMissing,
    createGame,
    loadGame,
    makeMove,
    pass,
    askForHint,
    exchange,
    resign,
    declareAbandoned,
    deleteGame,
    validateMove: validateMoveAction,
    repairRack,
    repairBonusWords,
  };
}

export default useGame;
