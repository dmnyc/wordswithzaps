import { whileBusy } from "../utils/busy";
import { NDKEvent, NDKFilter } from "@nostr-dev-kit/ndk";
import { SignerReadError } from "./signerCheck";
import { isDeletionMarker } from "./deletedEvents";
import type { GameState } from "../types/game";
import { OWN_GAME_ERROR, otherPlayer } from "../utils/otherPlayer";
import { RACK_SIZE, TILE_DISTRIBUTION } from "../engine/constants";
import {
  GAME_KIND,
  GAME_D_TAG_PREFIX,
  RACK_D_TAG_PREFIX,
  DecryptedGameEvent,
} from "../types/nostr";
import {
  getCurrentUser,
  fetchEvents,
  publishEvent,
  createEvent,
  ensureNDK,
  signWithTimeout,
  subscribeToEvents,
  getDiscoveryRelayUrls,
} from "./client";
import { getGameRelays, mainGameRelays, noteRelayFailure } from "./gameRelays";
import {
  encryptGameState,
  encryptToSelf,
  decryptFromSelf,
} from "./encryption";
import { recordGameState } from "../prizes/prizeStore";
import { compareGameStates, readGameState, rememberGameState } from "./gameStates";
import { saveLocalRack, type SavedRack } from "../utils/savedRack";

const TOTAL_TILES_IN_BAG = Object.values(TILE_DISTRIBUTION).reduce(
  (sum, count) => sum + count,
  0,
);

/**
 * Pure validation helper for incoming game state transitions.
 * Allows:
 * 1. Normal turn advances (turn.index + 1, activePlayer authored, matching lastMoveHash) on active games
 * 2. Terminal status updates (abandoned by either player, deleted by creator) on active games
 * 3. Player 2's initial 7-tile rack draw (same turn.index, bag reduced by RACK_SIZE, board & scores unchanged)
 */
export function validateStateTransition(
  currentState: GameState,
  newState: GameState,
  authorPubkey: string,
  expectedPreviousEventId: string,
): { valid: boolean; error?: string } {
  const players = [currentState.meta.playerOne, currentState.meta.playerTwo];
  if (!players.includes(authorPubkey)) {
    return {
      valid: false,
      error: `Unauthorized author: ${authorPubkey} is not a player in this game`,
    };
  }

  if (currentState.meta.status !== "active") {
    return {
      valid: false,
      error: `Game is already ${currentState.meta.status} and cannot transition`,
    };
  }

  // Allow terminal status transitions (resign / abandon / delete) from active games
  if (
    newState.meta.status === "abandoned" ||
    newState.meta.status === "deleted"
  ) {
    if (
      newState.meta.status === "deleted" &&
      authorPubkey !== currentState.meta.playerOne
    ) {
      return {
        valid: false,
        error: "Only the game creator can delete a game",
      };
    }
    return { valid: true };
  }

  // Allow Player 2's initial rack draw (reduces tileBag by RACK_SIZE without advancing turn)
  const currentBoardKeys = Object.keys(currentState.board);
  const newBoardKeys = Object.keys(newState.board);
  const initialDrawStillAvailable =
    currentState.tileBag.length + currentBoardKeys.length >
    TOTAL_TILES_IN_BAG - 2 * RACK_SIZE;
  if (
    initialDrawStillAvailable &&
    newState.meta.status === "active" &&
    newState.turn.index === currentState.turn.index &&
    newState.turn.activePlayer === currentState.turn.activePlayer &&
    authorPubkey === currentState.meta.playerTwo &&
    newState.tileBag.length === currentState.tileBag.length - RACK_SIZE &&
    newBoardKeys.length === currentBoardKeys.length &&
    JSON.stringify(newState.board) === JSON.stringify(currentState.board) &&
    newState.scoring.p1Score === currentState.scoring.p1Score &&
    newState.scoring.p2Score === currentState.scoring.p2Score &&
    newState.scoring.history.length === currentState.scoring.history.length
  ) {
    return { valid: true };
  }

  // Normal move / pass / exchange: turn index must increment by 1
  if (newState.turn.index !== currentState.turn.index + 1) {
    return {
      valid: false,
      error: `Invalid turn index: expected ${currentState.turn.index + 1}, got ${newState.turn.index}`,
    };
  }

  // Check lastMoveHash matches previous event (when known)
  if (
    expectedPreviousEventId &&
    newState.turn.lastMoveHash !== expectedPreviousEventId
  ) {
    return {
      valid: false,
      error: `Invalid lastMoveHash: expected ${expectedPreviousEventId}, got ${newState.turn.lastMoveHash}`,
    };
  }

  // Check it was the active player's turn
  if (authorPubkey !== currentState.turn.activePlayer) {
    return {
      valid: false,
      error: `Wrong player: expected ${currentState.turn.activePlayer}, got ${authorPubkey}`,
    };
  }

  return { valid: true };
}

/**
 * NostrSync - Handles game state synchronization via Nostr relays
 */
/**
 * Game-state events this tab published. NDK echoes our own publishes into our
 * subscriptions; decrypting them again would cost a signer round trip (a phone
 * prompt with a remote signer) for a state we already have. Events from the
 * same account on another device still come through.
 */
const publishedHere = new Set<string>();

/**
 * With only a few relays to ask, hear from all of them, since the newest move
 * may be on the slower one. A hung relay adds at most the grace period.
 */
const SHORT_LIST_FETCH = {
  timeoutMs: 8000,
  waitForAllRelays: true,
  graceAfterFirstAnswerMs: 1500,
};

function isTabHidden(): boolean {
  return typeof document !== "undefined" && document.hidden;
}
const MAX_PUBLISHED_HERE = 200;

function rememberPublished(id: string): void {
  publishedHere.add(id);
  if (publishedHere.size > MAX_PUBLISHED_HERE) {
    const oldest = publishedHere.values().next().value;
    if (oldest) publishedHere.delete(oldest);
  }
}

/** The player has a saved rack, but it couldn't be read. */
export class RackReadError extends Error {
  constructor() {
    super("Couldn't read your tiles.");
    this.name = "RackReadError";
  }
}

/**
 * When to date an event so it replaces `previous`. A relay keeps the one with
 * the later date, so a slow clock on this device would get the move ignored.
 */
const MAX_CLOCK_DRIFT_SECONDS = 600;
function dateAfter(previous: number): number {
  const now = Math.floor(Date.now() / 1000);
  return previous >= now && previous - now < MAX_CLOCK_DRIFT_SECONDS ? previous + 1 : now;
}

export class NostrSync {
  private gameId: string;
  private opponentPubkey: string;
  private unsubscribe: (() => void) | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatMs: number | null = null;
  private visibilityHandler: (() => void) | null = null;
  private subscriptionGeneration = 0;
  private subscriptionCallbacks: {
    onUpdate: (event: DecryptedGameEvent) => void;
    onError?: (error: Error) => void;
  } | null = null;

  // Timestamp of the newest rack this game has seen, so an older copy from
  // another relay never replaces it.
  private rackSeenAt = 0;
  private lastRack: SavedRack | null = null;
  /** Date of the player's newest game event, here or from another device. */
  private ownStateAt = 0;

  constructor(gameId: string, opponentPubkey: string) {
    this.gameId = gameId;
    this.opponentPubkey = opponentPubkey;
  }

  /**
   * Get the d-tag for game state events
   */
  private getGameDTag(): string {
    return `${GAME_D_TAG_PREFIX}${this.gameId}`;
  }

  /** Who one of your own game events was encrypted for: the other player it names. */
  private opponentOf(event: NDKEvent, myPubkey: string): string {
    const players = event.tags.filter((t) => t[0] === "p").map((t) => t[1]);
    return otherPlayer(players, myPubkey) || this.opponentPubkey;
  }

  /**
   * Get the d-tag for player rack events
   */
  private getRackDTag(): string {
    return `${RACK_D_TAG_PREFIX}${this.gameId}`;
  }

  /** The game's own relays: the main defaults and a few from each player. */
  private async gameRelays(myPubkey: string, opponent = this.opponentPubkey): Promise<string[]> {
    return getGameRelays([myPubkey, opponent]);
  }

  /**
   * Fetch the latest game state. Looks on the game's own relays, and on every
   * relay we know when it isn't there. `wide` goes straight to all of them.
   */
  async fetchLatestGameState(
    options: { wide?: boolean } = {},
  ): Promise<DecryptedGameEvent | null> {
    const user = getCurrentUser();
    if (!user?.pubkey) {
      throw new Error("Must be logged in to fetch game state");
    }

    const filter: NDKFilter = {
      kinds: [GAME_KIND],
      "#d": [this.getGameDTag()],
    };

    if (!options.wide) {
      const events = await fetchEvents(filter, {
        relayUrls: await this.gameRelays(user.pubkey),
        ...SHORT_LIST_FETCH,
      });
      const latest = await this.newestReadable(events, user.pubkey);
      if (latest) return latest;
    }

    const relayUrls = await getDiscoveryRelayUrls([
      user.pubkey,
      this.opponentPubkey,
    ]);
    let events = await fetchEvents(filter, {
      relayUrls,
      timeoutMs: 8000,
    });

    if (events.length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      events = await fetchEvents(filter, {
        relayUrls,
        timeoutMs: 8000,
      });
    }

    return this.newestReadable(events, user.pubkey);
  }

  /**
   * The latest of these game events that we can decrypt. The players' own come
   * first: anyone can publish an event under this game's name.
   */
  private async newestReadable(
    events: NDKEvent[],
    myPubkey: string,
  ): Promise<DecryptedGameEvent | null> {
    // Nothing to decrypt in a deletion marker; don't ask the signer.
    const sorted = events
      .filter((event) => !isDeletionMarker(event))
      .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
    const isPlayer = (e: NDKEvent) => e.pubkey === myPubkey || e.pubkey === this.opponentPubkey;
    return (
      (await this.latestOf(sorted.filter(isPlayer), myPubkey)) ??
      (await this.latestOf(sorted.filter((e) => !isPlayer(e)), myPubkey))
    );
  }

  private async latestOf(sorted: NDKEvent[], myPubkey: string): Promise<DecryptedGameEvent | null> {
    let latest: DecryptedGameEvent | null = null;
    for (const event of sorted) {
      // The move that `latest` answers, so an earlier one: no need to read it.
      if (latest?.state.turn.lastMoveHash === event.id) continue;
      try {
        const found = await this.read(event, myPubkey);
        if (
          !latest ||
          compareGameStates(
            { state: found.state, createdAt: found.event.created_at },
            { state: latest.state, createdAt: latest.event.created_at },
          ) > 0
        ) {
          latest = found;
        }
      } catch (err) {
        // The signer hasn't confirmed the account; the next event can't do better.
        if (err instanceof SignerReadError) return latest;
        // Failed to decrypt, try next event
        console.warn("Failed to decrypt event:", event.id, err);
      }
    }
    return latest;
  }

  private async read(event: NDKEvent, myPubkey: string): Promise<DecryptedGameEvent> {
    const createdAt = event.created_at || 0;
    if (event.pubkey === myPubkey) this.ownStateAt = Math.max(this.ownStateAt, createdAt);
    const state = await readGameState(event, myPubkey, this.opponentOf(event, myPubkey));
    return {
      event: {
        id: event.id,
        pubkey: event.pubkey,
        created_at: createdAt,
        kind: GAME_KIND,
        tags: event.tags,
        content: event.content,
        sig: event.sig || "",
      },
      state,
    };
  }

  /**
   * Publish a new game state to the game's relays. If they don't take it, it
   * goes to every relay we know.
   */
  async publishGameState(
    state: GameState,
    previousEventId?: string,
  ): Promise<string> {
    void previousEventId;
    const user = getCurrentUser();
    if (!user?.pubkey) {
      throw new Error("Must be logged in to publish game state");
    }

    // Only ever the other player in this game. Anyone else would get a readable
    // copy (with the tile bag), and the real opponent couldn't read the move.
    const opponentPubkey = otherPlayer(
      [state.meta.playerOne, state.meta.playerTwo],
      user.pubkey,
    );
    if (!opponentPubkey) {
      throw new Error("You're not a player in this game");
    }

    // Encrypt while the relay lists load; neither depends on the other.
    const encrypting = encryptGameState(opponentPubkey, state);

    const loadingRelays = this.gameRelays(user.pubkey, opponentPubkey);

    const encryptedContent = await encrypting;

    // Create the event with proper tags
    const event = createEvent(GAME_KIND, encryptedContent, [
      ["d", this.getGameDTag()],
      ["p", state.meta.playerOne],
      ["p", state.meta.playerTwo],
    ]);

    // Sign first so the id is known before NDK echoes the event locally.
    event.ndk = await ensureNDK();
    event.created_at = dateAfter(this.ownStateAt);
    await signWithTimeout(event);
    rememberPublished(event.id);
    rememberGameState(event.id, user.pubkey, state);
    const relays = await publishEvent(event, {
      onlyRelays: await loadingRelays,
      onRelayFailure: noteRelayFailure,
    });
    this.ownStateAt = event.created_at;
    // Only once it's out: a move that never published must not count.
    recordGameState(state, { createdAt: event.created_at });
    console.log(
      `[game] state confirmed by ${relays.size} relay(s) for game ${this.gameId}`,
    );

    return event.id;
  }

  /**
   * Fetch player's rack from the game's relays, or from every relay we know if
   * it isn't there (or with `wide`). With `newerOnly`, null means nothing newer
   * than the last rack seen. Throws RackReadError when there's one it can't read.
   */
  async fetchPlayerRack(
    options: { wide?: boolean; newerOnly?: boolean } = {},
  ): Promise<SavedRack | null> {
    const user = getCurrentUser();
    if (!user?.pubkey) {
      throw new Error("Must be logged in to fetch rack");
    }

    const filter: NDKFilter = {
      kinds: [GAME_KIND],
      authors: [user.pubkey],
      "#d": [this.getRackDTag()],
    };

    let events: NDKEvent[] = [];
    if (!options.wide) {
      events = await fetchEvents(filter, {
        relayUrls: await this.gameRelays(user.pubkey),
        ...SHORT_LIST_FETCH,
      });
    }
    if (events.length === 0) {
      events = await fetchEvents(filter, {
        relayUrls: await getDiscoveryRelayUrls([user.pubkey]),
        timeoutMs: 8000,
      });
    }

    if (events.length === 0) {
      return options.newerOnly ? null : this.lastRack;
    }

    // Get the most recent
    const sorted = events.sort(
      (a, b) => (b.created_at || 0) - (a.created_at || 0),
    );
    const latest = sorted[0];
    const savedAt = latest.created_at || 0;
    if (savedAt < this.rackSeenAt || (this.lastRack && savedAt === this.rackSeenAt)) {
      return options.newerOnly ? null : this.lastRack;
    }

    let rack: SavedRack;
    try {
      rack = await decryptFromSelf<SavedRack>(latest.content);
      if (!Array.isArray(rack?.rack)) throw new Error("not a rack");
    } catch (err) {
      console.error("Failed to decrypt rack:", err);
      throw new RackReadError();
    }
    // A newer rack may have been saved while this one was decrypting.
    if (savedAt < this.rackSeenAt) return options.newerOnly ? null : this.lastRack;
    this.rackSeenAt = savedAt;
    this.lastRack = rack;
    return rack;
  }

  /**
   * Save player's rack to relays (encrypted to self), and on this device
   */
  async savePlayerRack(rack: SavedRack): Promise<void> {
    const user = getCurrentUser();
    if (!user?.pubkey) {
      throw new Error("Must be logged in to save rack");
    }

    saveLocalRack(this.gameId, user.pubkey, rack);
    const [encryptedContent, onlyRelays] = await Promise.all([
      encryptToSelf(rack),
      this.gameRelays(user.pubkey),
    ]);

    const event = createEvent(GAME_KIND, encryptedContent, [
      ["d", this.getRackDTag()],
    ]);
    event.created_at = dateAfter(this.rackSeenAt);

    const relays = await publishEvent(event, {
      onlyRelays,
      onRelayFailure: noteRelayFailure,
    });
    this.rackSeenAt = Math.max(this.rackSeenAt, event.created_at || 0);
    this.lastRack = rack;
    console.log(
      `[game] rack confirmed by ${relays.size} relay(s) for game ${this.gameId}`,
    );
  }

  /**
   * Publish NIP-09 deletion events for this game (creator's events only)
   */
  async publishDeletionForGame(reason: string = "Game deleted"): Promise<void> {
    const user = getCurrentUser();
    if (!user?.pubkey) {
      throw new Error("Must be logged in to delete game");
    }

    const dTag = this.getGameDTag();
    const relayUrls = await getDiscoveryRelayUrls([
      user.pubkey,
      this.opponentPubkey,
    ]);
    const events = await fetchEvents(
      {
        kinds: [GAME_KIND],
        authors: [user.pubkey],
        "#d": [dTag],
        limit: 50,
      },
      {
        relayUrls,
        timeoutMs: 8000,
      },
    );

    if (events.length === 0) return;

    const tags: string[][] = events.map((event) => ["e", event.id]);
    tags.push(["a", `${GAME_KIND}:${user.pubkey}:${dTag}`]);
    tags.push(["k", GAME_KIND.toString()]);

    const deletionEvent = createEvent(5, reason, tags);
    await publishEvent(deletionEvent, { additionalRelays: relayUrls });
  }

  /**
   * Subscribe to game state updates on the game's relays.
   */
  subscribeToGameUpdates(
    onUpdate: (event: DecryptedGameEvent) => void,
    onError?: (error: Error) => void,
    options?: { heartbeatMs?: number },
  ): void {
    this.subscriptionCallbacks = { onUpdate, onError };
    this.heartbeatMs = options?.heartbeatMs ?? null;
    // Subscribing twice must not orphan the first subscription.
    this.unsubscribeOnly();
    this.startSubscription();
    this.startHeartbeat();
  }

  private startSubscription(): void {
    const user = getCurrentUser();
    if (!user?.pubkey) {
      this.subscriptionCallbacks?.onError?.(
        new Error("Must be logged in to subscribe"),
      );
      return;
    }

    const generation = ++this.subscriptionGeneration;
    const seenEventIds = new Set<string>();

    const filter: NDKFilter = {
      kinds: [GAME_KIND],
      "#d": [this.getGameDTag()],
      since: Math.floor(Date.now() / 1000) - 60, // Last minute
    };

    const handleEvent = async (event: NDKEvent) => {
      if (seenEventIds.has(event.id)) return;
      seenEventIds.add(event.id);
      if (publishedHere.has(event.id)) return;
      if (isDeletionMarker(event)) return;
      try {
        this.subscriptionCallbacks?.onUpdate(await this.read(event, user.pubkey));
      } catch (err) {
        this.subscriptionCallbacks?.onError?.(err as Error);
      }
    };

    // Start right away on the main defaults (usually connected already), then
    // add the players' relays once their lists are in.
    const main = mainGameRelays();
    const mainSub = subscribeToEvents(filter, handleEvent, undefined, {
      relayUrls: main,
    });
    let playerSub: { unsubscribe: () => void } | null = null;

    this.unsubscribe = () => {
      mainSub.unsubscribe();
      playerSub?.unsubscribe();
      playerSub = null;
    };

    this.gameRelays(user.pubkey)
      .then((relayUrls) => {
        if (generation !== this.subscriptionGeneration) return;
        const rest = relayUrls.filter((url) => !main.includes(url));
        if (!this.subscriptionCallbacks || rest.length === 0) return;
        playerSub = subscribeToEvents(filter, handleEvent, undefined, {
          relayUrls: rest,
        });
      })
      .catch(() => {
        // The main defaults stay subscribed
      });
  }

  private startHeartbeat(): void {
    if (!this.heartbeatMs || this.heartbeatMs <= 0) return;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }
    this.heartbeatTimer = setInterval(() => {
      // Nothing to refresh while the tab is hidden; resubscribe on return.
      if (!this.subscriptionCallbacks || isTabHidden()) return;
      this.unsubscribeOnly();
      this.startSubscription();
    }, this.heartbeatMs);
    if (!this.visibilityHandler && typeof document !== "undefined") {
      this.visibilityHandler = () => {
        if (isTabHidden() || !this.subscriptionCallbacks) return;
        this.unsubscribeOnly();
        this.startSubscription();
      };
      document.addEventListener("visibilitychange", this.visibilityHandler);
    }
  }

  private unsubscribeOnly(): void {
    this.subscriptionGeneration += 1;
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  /**
   * Stop listening for updates
   */
  stopSubscription(): void {
    this.subscriptionCallbacks = null;
    this.unsubscribeOnly();
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.visibilityHandler && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.visibilityHandler);
      this.visibilityHandler = null;
    }
  }

  /**
   * Validate an incoming state update
   */
  validateStateUpdate(
    currentState: GameState,
    newEvent: DecryptedGameEvent,
    expectedPreviousEventId: string,
  ): { valid: boolean; error?: string } {
    return validateStateTransition(
      currentState,
      newEvent.state,
      newEvent.event.pubkey,
      expectedPreviousEventId,
    );
  }

  /**
   * Create initial game state, draw Player 1's rack, and publish ONCE.
   * Publishing once (instead of publishing full bag and then reduced bag in the
   * same Unix second) avoids NIP-01 addressable-event tie-breaking where relays
   * can discard the reduced-bag event.
   */
  static createGame(
    playerOne: string,
    playerTwo: string,
    options: { invited?: boolean; rematch?: boolean } = {},
  ): ReturnType<typeof NostrSync.startGame> {
    return whileBusy(() => NostrSync.startGame(playerOne, playerTwo, options));
  }

  private static async startGame(
    playerOne: string,
    playerTwo: string,
    { invited = false, rematch = false }: { invited?: boolean; rematch?: boolean },
  ): Promise<{
    gameId: string;
    state: GameState;
    playerOneRack: string[];
    eventId: string;
  }> {
    // Every way to start a game ends up here.
    if (playerOne.toLowerCase() === playerTwo.toLowerCase()) throw new Error(OWN_GAME_ERROR);

    // Import here to avoid circular dependency
    const { GameEngine } = await import("../engine/GameEngine");

    const initialState = GameEngine.initializeGame(playerOne, playerTwo);
    const [playerOneRack, remainingBag] = GameEngine.drawInitialRack(
      initialState.tileBag,
    );
    const state: GameState = {
      ...initialState,
      meta: {
        ...initialState.meta,
        // Moves are comments (kind 1111). Written into the game, so one that
        // started without it stays on kind 1.
        comments: true,
        ...(invited && { invited: true }),
        ...(rematch && { rematch: true }),
      },
      tileBag: remainingBag,
    };

    const sync = new NostrSync(state.meta.gameId, playerTwo);
    await sync.savePlayerRack({ rack: playerOneRack, movedAt: 0 });
    const eventId = await sync.publishGameState(state, "");

    // Record that Player 1 already drew their initial rack so an immediate
    // loadGame() never draws a second rack if relay rack propagation lags
    localStorage.setItem(`wwz_drew_initial_${state.meta.gameId}_${playerOne}`, "true");

    return { gameId: state.meta.gameId, state, playerOneRack, eventId };
  }
}

export default NostrSync;
