/**
 * Notification Store
 *
 * Manages zap and game-thread notifications with localStorage persistence.
 * Follows the same singleton + listener pattern as walletStore.ts.
 */

/** Each account's list is under this and its pubkey. */
const STORAGE_PREFIX = "wwz_notifications_v2_";
/** One list for whoever was signed in, before each account had its own. */
const SHARED_KEY = "wwz_notifications_v1";
const MAX_NOTIFICATIONS = 150;
// Storage left behind by the in-app DM feature, which has been removed.
const LEGACY_DM_KEY_PREFIX = "wwz_dm_";

export type NotificationType = "zap" | "thread";

export interface Notification {
  id: string;
  type: NotificationType;
  fromPubkey: string;
  /** Zap comment, or the thread post's text. */
  content?: string;
  amount?: number;
  createdAt: number;
  read: boolean;
  /** The game this is about, when known. */
  gameId?: string;
  gameAddress?: string;
  /** Thread posts: the post itself, so it can be answered. */
  eventId?: string;
  /** Thread posts: their e, p, and a tags (what a reply needs). */
  tags?: string[][];
  /** Thread posts: a relay the post was seen on. */
  relay?: string;
}

const KNOWN_TYPES = new Set<NotificationType>(["zap", "thread"]);

const HEX_64 = /^[0-9a-f]{64}$/;
const isOptionalText = (value: unknown) => value === undefined || typeof value === "string";

/**
 * Stored lists can hold what a stranger sent before it was checked on arrival.
 * One bad entry must not take the page down on every load.
 */
function isReadable(n: Notification | null): n is Notification {
  return (
    Boolean(n) &&
    typeof n === "object" &&
    typeof n!.id === "string" &&
    KNOWN_TYPES.has(n!.type) &&
    typeof n!.fromPubkey === "string" &&
    HEX_64.test(n!.fromPubkey) &&
    isOptionalText(n!.content) &&
    isOptionalText(n!.gameId) &&
    isOptionalText(n!.gameAddress) &&
    (n!.amount === undefined || n!.amount === null || Number.isFinite(n!.amount)) &&
    Number.isFinite(n!.createdAt) &&
    (n!.tags === undefined ||
      (Array.isArray(n!.tags) &&
        n!.tags.every((t) => Array.isArray(t) && t.every((part) => typeof part === "string"))))
  );
}

// --- State ---
let _notifications: Notification[] = [];
/** Whose list this is; null when signed out, and nothing is saved. */
let _owner: string | null = null;

// State listeners
type StateListener = () => void;
const stateListeners: Set<StateListener> = new Set();

function notifyListeners() {
  stateListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      /* ignore */
    }
  });
}

function capNotifications(notifications: Notification[]): Notification[] {
  return notifications
    .filter(isReadable)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_NOTIFICATIONS);
}

/** Drop stored DM conversations and messages from before DMs were removed. */
function clearLegacyDMStorage(): void {
  try {
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(LEGACY_DM_KEY_PREFIX)) stale.push(key);
    }
    stale.forEach((key) => localStorage.removeItem(key));
  } catch {
    /* ignore */
  }
}

// --- Storage ---

function load(owner: string): Notification[] {
  try {
    const shared = localStorage.getItem(SHARED_KEY);
    const stored = localStorage.getItem(STORAGE_PREFIX + owner) ?? shared;
    // The old shared list goes to the first account to sign in, once.
    if (shared !== null) localStorage.removeItem(SHARED_KEY);
    if (stored) {
      const parsed: unknown = JSON.parse(stored);
      return Array.isArray(parsed) ? capNotifications(parsed as Notification[]) : [];
    }
  } catch {
    /* ignore */
  }
  return [];
}

/** Both lists together. Read in either is read. */
function merge(a: Notification[], b: Notification[]): Notification[] {
  const byId = new Map(a.map((n) => [n.id, n]));
  for (const n of b) {
    const known = byId.get(n.id);
    if (!known) byId.set(n.id, n);
    else if (n.read && !known.read) byId.set(n.id, { ...known, read: true });
  }
  return capNotifications([...byId.values()]);
}

/** Keep the list, along with whatever another tab saved meanwhile. */
function saveMerged(): void {
  if (_owner) _notifications = merge(_notifications, load(_owner));
  save(_notifications);
}

function save(notifications: Notification[]): void {
  if (!_owner) return;
  try {
    localStorage.setItem(STORAGE_PREFIX + _owner, JSON.stringify(notifications));
  } catch {
    /* ignore */
  }
}

// Initialize
if (typeof window !== "undefined") {
  clearLegacyDMStorage();
  // New or read in another tab.
  window.addEventListener("storage", (event) => {
    if (!_owner || event.key !== STORAGE_PREFIX + _owner) return;
    _notifications = merge(_notifications, load(_owner));
    notifyListeners();
  });
}

// --- Public API ---

/** Show this account's notifications; null when signed out. */
export function openNotifications(pubkey: string | null): void {
  if (pubkey === _owner) return;
  _owner = pubkey;
  _notifications = pubkey ? load(pubkey) : [];
  if (pubkey) save(_notifications);
  notifyListeners();
}

export function getNotifications(): Notification[] {
  return _notifications;
}

export function getUnreadCount(): number {
  return _notifications.filter((n) => !n.read).length;
}

export function addNotifications(incoming: Notification[]): void {
  if (incoming.length === 0) return;

  const existingIds = new Set(_notifications.map((n) => n.id));
  const toAdd: Notification[] = [];
  for (const n of incoming) {
    if (!n.id || existingIds.has(n.id)) continue;
    existingIds.add(n.id);
    toAdd.push(n);
  }
  if (toAdd.length === 0) return;

  _notifications = capNotifications([...toAdd, ..._notifications]);
  saveMerged();
  notifyListeners();
}

export function addNotification(notification: Notification): void {
  addNotifications([notification]);
}

export function markRead(id: string): void {
  const idx = _notifications.findIndex((n) => n.id === id);
  if (idx === -1 || _notifications[idx].read) return;

  _notifications = _notifications.map((n) =>
    n.id === id ? { ...n, read: true } : n,
  );
  saveMerged();
  notifyListeners();
}

export function markAllRead(): void {
  if (_notifications.every((n) => n.read)) return;

  _notifications = _notifications.map((n) => ({ ...n, read: true }));
  saveMerged();
  notifyListeners();
}

export function clearNotifications(): void {
  _notifications = [];
  save(_notifications);
  notifyListeners();
}

// True while the first relay fetch after sign-in is still running.
let _syncing = false;

export function isNotificationsSyncing(): boolean {
  return _syncing;
}

export function setNotificationsSyncing(syncing: boolean): void {
  if (_syncing === syncing) return;
  _syncing = syncing;
  notifyListeners();
}

export function subscribeToNotificationStore(
  listener: StateListener,
): () => void {
  stateListeners.add(listener);
  return () => stateListeners.delete(listener);
}
