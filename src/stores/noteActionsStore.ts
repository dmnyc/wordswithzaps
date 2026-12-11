/**
 * What you've done to notes in the bell and game threads, remembered on this
 * device: the emoji you reacted with, the sats you zapped, and whether you
 * reposted, per note. Lets the heart, bolt, and repost icons stay lit after
 * modals close or the page reloads.
 */
type Listener = () => void;

interface NoteActions {
  reactions: Record<string, string>;
  zaps: Record<string, number>;
  reposts: Record<string, boolean>;
}

const KEY_PREFIX = "wwz_note_actions_v1_";
const MAX_ENTRIES = 300;
const listeners = new Set<Listener>();
let owner: string | null = null;
let state: NoteActions = { reactions: {}, zaps: {}, reposts: {} };

function load(pubkey: string | null | undefined): NoteActions {
  if (!pubkey) return { reactions: {}, zaps: {}, reposts: {} };
  try {
    const raw = localStorage.getItem(KEY_PREFIX + pubkey);
    const parsed = raw ? (JSON.parse(raw) as Partial<NoteActions>) : {};
    return {
      reactions: parsed.reactions ?? {},
      zaps: parsed.zaps ?? {},
      reposts: parsed.reposts ?? {},
    };
  } catch {
    return { reactions: {}, zaps: {}, reposts: {} };
  }
}

// Keep only the newest entries (insertion order) so storage stays small.
function trim<T>(record: Record<string, T>): Record<string, T> {
  const entries = Object.entries(record);
  return entries.length > MAX_ENTRIES ? Object.fromEntries(entries.slice(-MAX_ENTRIES)) : record;
}

function save(pubkey: string, next: NoteActions) {
  state = {
    reactions: trim(next.reactions),
    zaps: trim(next.zaps),
    reposts: trim(next.reposts),
  };
  try {
    localStorage.setItem(KEY_PREFIX + pubkey, JSON.stringify(state));
  } catch {
    // Ignore storage errors
  }
  listeners.forEach((l) => l());
}

/** The note actions for `pubkey` (you), loaded on first use. */
export function getNoteActions(pubkey: string | null | undefined): NoteActions {
  if ((pubkey ?? null) !== owner) {
    owner = pubkey ?? null;
    state = load(pubkey);
  }
  return state;
}

export function subscribeToNoteActions(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function recordReaction(pubkey: string, eventId: string, emoji: string) {
  const current = getNoteActions(pubkey);
  save(pubkey, { ...current, reactions: { ...current.reactions, [eventId]: emoji } });
}

export function forgetReaction(pubkey: string, eventId: string) {
  const current = getNoteActions(pubkey);
  const reactions = { ...current.reactions };
  delete reactions[eventId];
  save(pubkey, { ...current, reactions });
}

export function recordZap(pubkey: string, eventId: string, sats: number) {
  const current = getNoteActions(pubkey);
  save(pubkey, {
    ...current,
    zaps: { ...current.zaps, [eventId]: (current.zaps[eventId] ?? 0) + sats },
  });
}

/** Remember relay-confirmed zaps for `eventId` without double-counting. */
export function syncZap(pubkey: string, eventId: string, sats: number) {
  if (sats <= 0) return;
  const current = getNoteActions(pubkey);
  if ((current.zaps[eventId] ?? 0) >= sats) return;
  save(pubkey, {
    ...current,
    zaps: { ...current.zaps, [eventId]: sats },
  });
}

export function recordRepost(pubkey: string, eventId: string) {
  const current = getNoteActions(pubkey);
  save(pubkey, { ...current, reposts: { ...current.reposts, [eventId]: true } });
}

export function forgetRepost(pubkey: string, eventId: string) {
  const current = getNoteActions(pubkey);
  const reposts = { ...current.reposts };
  delete reposts[eventId];
  save(pubkey, { ...current, reposts });
}
