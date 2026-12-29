/** Reading game events, and telling which one is the latest. */
import type { NDKEvent } from "@nostr-dev-kit/ndk";
import { recordGameState } from "../prizes/prizeStore";
import type { GameState } from "../types/game";
import { decryptGameState } from "./encryption";

/**
 * States already decrypted, by account and event. Reading one can mean a prompt
 * from the player's signer, and the same event comes up in every check.
 */
const states = new Map<string, Promise<GameState>>();
const MAX_STATES = 200;
const keyOf = (eventId: string, me: string) => `${me}:${eventId}`;

function remember(key: string, state: Promise<GameState>): void {
  states.set(key, state);
  if (states.size > MAX_STATES) states.delete(states.keys().next().value!);
}

/** A state this tab published, so it's never decrypted to be read back. */
export function rememberGameState(eventId: string, me: string, state: GameState): void {
  remember(keyOf(eventId, me), Promise.resolve(state));
}

/** The state in a game event. `opponent` is who the player's own are encrypted for. */
export async function readGameState(
  event: Pick<NDKEvent, "id" | "pubkey" | "content" | "created_at">,
  me: string,
  opponent: string,
): Promise<GameState> {
  const key = keyOf(event.id, me);
  let reading = states.get(key);
  if (!reading) {
    reading = decryptGameState<GameState>(
      event.pubkey === me ? opponent : event.pubkey,
      event.content,
    );
    remember(key, reading);
    reading.catch(() => {
      if (states.get(key) === reading) states.delete(key);
    });
  }
  const state = await reading;
  recordGameState(state, { createdAt: event.created_at });
  return state;
}

/**
 * Above 0 when `a` is the later state of a game. The turn number decides, since
 * players' clocks can disagree. On the same turn, an ended game comes after one
 * still going, and a smaller bag means player two has drawn.
 */
export function compareGameStates(
  a: { state: GameState; createdAt: number },
  b: { state: GameState; createdAt: number },
): number {
  const ended = (s: GameState) => (s.meta.status === "active" ? 0 : 1);
  return (
    a.state.turn.index - b.state.turn.index ||
    ended(a.state) - ended(b.state) ||
    b.state.tileBag.length - a.state.tileBag.length ||
    a.createdAt - b.createdAt
  );
}
