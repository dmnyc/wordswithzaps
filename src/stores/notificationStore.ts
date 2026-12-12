/**
 * Notification Store
 *
 * Manages zap and game-thread notifications with localStorage persistence.
 * Follows the same singleton + listener pattern as walletStore.ts.
 */

const STORAGE_KEY = "wwz_notifications_v1";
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

// --- State ---
let _notifications: Notification[] = [];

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
    .filter((n) => KNOWN_TYPES.has(n.type))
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

function load(): Notification[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const notifications = JSON.parse(stored) as Notification[];
      return capNotifications(notifications);
    }
  } catch {
    /* ignore */
  }
  return [];
}

function save(notifications: Notification[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(notifications));
  } catch {
    /* ignore */
  }
}

// Initialize
if (typeof window !== "undefined") {
  clearLegacyDMStorage();
  _notifications = load();
}

// --- Public API ---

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
  save(_notifications);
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
  save(_notifications);
  notifyListeners();
}

export function markAllRead(): void {
  if (_notifications.every((n) => n.read)) return;

  _notifications = _notifications.map((n) => ({ ...n, read: true }));
  save(_notifications);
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
