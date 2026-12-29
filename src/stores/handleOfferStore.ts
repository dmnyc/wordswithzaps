/**
 * The offer to add a tester's Words With Zaps handle to their profile. Shown
 * as a card in the lobby and a message in the bell, each dismissed on its own.
 */
import { loadListedKeys } from "../hooks/useListedKey";
import { handleIn, handleVerifies } from "../nostr/handle";
import { fetchProfile } from "../nostr/profiles";

export interface HandleOffer {
  pubkey: string;
  handle: string;
  /** The address on the profile now, which the handle would replace. */
  replaces: string | null;
  inLobby: boolean;
  inBell: boolean;
  unread: boolean;
}

interface Dismissed {
  handle: string;
  lobby?: boolean;
  bell?: boolean;
  read?: boolean;
}

const storageKey = (pubkey: string) => `wwz_handle_offer_${pubkey}`;
let _offer: HandleOffer | null = null;
let _asked = 0;
const listeners = new Set<() => void>();

function set(offer: HandleOffer | null): void {
  if (offer === _offer) return;
  _offer = offer;
  listeners.forEach((listener) => listener());
}

export function getHandleOffer(): HandleOffer | null {
  return _offer;
}

export function subscribeHandleOffer(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function loadDismissed(pubkey: string, handle: string): Dismissed {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(pubkey)) ?? "null") as Dismissed | null;
    // A new handle is a new offer.
    if (saved?.handle === handle) return saved;
  } catch {
    /* Offered again. */
  }
  return { handle };
}

function dismiss(change: Omit<Dismissed, "handle">): void {
  if (!_offer) return;
  const { pubkey, handle } = _offer;
  const next = { ...loadDismissed(pubkey, handle), ...change };
  try {
    localStorage.setItem(storageKey(pubkey), JSON.stringify(next));
  } catch {
    /* Offered again next time. */
  }
  show(_offer, next);
}

function show(offer: HandleOffer, dismissed: Dismissed): void {
  set({
    ...offer,
    inLobby: offer.inLobby && !dismissed.lobby,
    inBell: offer.inBell && !dismissed.bell,
    unread: offer.unread && !dismissed.read && !dismissed.bell,
  });
}

// Read or dismissed in another tab.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (!_offer || event.key !== storageKey(_offer.pubkey)) return;
    show(_offer, loadDismissed(_offer.pubkey, _offer.handle));
  });
}

/** Closed in the lobby: the message stays in the bell. */
export const dismissHandleCard = () => dismiss({ lobby: true });
/** Removed from the bell, which ends the offer everywhere. */
export const dismissHandleMessage = () => dismiss({ lobby: true, bell: true });
export const markHandleRead = () => {
  if (_offer?.unread) dismiss({ read: true });
};

/** It's on the profile now. */
export function endHandleOffer(): void {
  set(null);
}

/** Look for a handle this player hasn't added. Null when signed out. */
export async function checkHandleOffer(pubkey: string | null): Promise<void> {
  const asked = ++_asked;
  if (_offer?.pubkey !== pubkey) set(null);
  if (!pubkey) return;
  try {
    const handle = handleIn(await loadListedKeys(), pubkey);
    if (!handle) return;
    const dismissed = loadDismissed(pubkey, handle);
    if (dismissed.bell) return;
    const profile = await fetchProfile(pubkey, { fresh: true });
    const now = profile?.nip05?.trim() || null;
    if (!profile || now?.toLowerCase() === handle.toLowerCase()) return;
    // An address other apps would show as false is worse than none.
    if (!(await handleVerifies(handle, pubkey)) || asked !== _asked) return;
    set({
      pubkey,
      handle,
      replaces: now,
      inLobby: !dismissed.lobby,
      inBell: true,
      unread: !dismissed.read,
    });
  } catch {
    /* Asked again on the next visit. */
  }
}
