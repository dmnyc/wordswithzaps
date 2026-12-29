import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  getNotifications,
  getUnreadCount,
  markAllRead,
  markRead,
  clearNotifications,
  subscribeToNotificationStore,
} from "../stores/notificationStore";
import type { Notification } from "../stores/notificationStore";
import { getModeration, subscribeToModeration } from "../stores/moderationStore";
import { isMutedNotification } from "../utils/mute";
import { judgeSpam, loadSpamModel, spamModelReady } from "../nostr/spam";
import { getCurrentUser } from "../nostr/client";
import { getCachedGameThread } from "../nostr/share";
import { getUserGamesSnapshot, subscribeUserGames } from "../stores/userGamesStore";
import { opponentsOf } from "../utils/zapKind";

let _snapshot = {
  notifications: getNotifications(),
  unreadCount: getUnreadCount(),
};

function getSnapshot() {
  const notifications = getNotifications();
  const unreadCount = getUnreadCount();

  if (
    notifications !== _snapshot.notifications ||
    unreadCount !== _snapshot.unreadCount
  ) {
    _snapshot = { notifications, unreadCount };
  }
  return _snapshot;
}

/**
 * Never judged as spam: you, people you follow, anyone you've played, and the
 * players of the game the post is about. Until your follow list loads, only the players are
 * known, as in Sidecar's check without a network.
 */
export function isVouched(
  pubkey: string,
  n: Notification,
  follows: Set<string> | null,
  opponents: ReadonlySet<string>,
): boolean {
  if (pubkey === getCurrentUser()?.pubkey) return true;
  if (follows?.has(pubkey) || opponents.has(pubkey)) return true;
  const playerOne = n.gameAddress?.split(":")[1];
  if (playerOne === pubkey) return true;
  if (n.gameId) {
    const thread = getCachedGameThread(n.gameId);
    if (thread && (thread.rootAuthor === pubkey || thread.lastAuthor === pubkey)) return true;
  }
  return false;
}

/**
 * The bell's notifications with your mute list applied, and the strangers'
 * posts nspam takes for spam split off (shown collapsed, never hidden).
 */
export function useNotifications(): {
  notifications: Notification[];
  /** Likely spam from people you don't follow or play with. */
  spam: Notification[];
  unreadCount: number;
  totalUnread: number;
  markAllRead: () => void;
  markRead: (id: string) => void;
  clearNotifications: () => void;
} {
  const snapshot = useSyncExternalStore(subscribeToNotificationStore, getSnapshot);
  const moderation = useSyncExternalStore(subscribeToModeration, getModeration);
  const [modelReady, setModelReady] = useState(spamModelReady);

  // Only game threads: a post saved before that rule (no game) stays out.
  const unmuted = useMemo(
    () =>
      snapshot.notifications.filter(
        (n) => (n.type !== "thread" || n.gameId) && !isMutedNotification(moderation.mute, n),
      ),
    [snapshot.notifications, moderation.mute],
  );

  const { games } = useSyncExternalStore(subscribeUserGames, getUserGamesSnapshot);
  const opponents = useMemo(() => opponentsOf(getCurrentUser()?.pubkey, games), [games]);

  // Load the model only once there is a stranger's post to read.
  const needsModel = useMemo(
    () =>
      !modelReady &&
      unmuted.some((n) => n.type === "thread" && !isVouched(n.fromPubkey, n, moderation.follows, opponents)),
    [modelReady, unmuted, moderation.follows, opponents],
  );
  useEffect(() => {
    if (!needsModel) return;
    let live = true;
    loadSpamModel().then((ok) => {
      if (live && ok) setModelReady(true);
    });
    return () => {
      live = false;
    };
  }, [needsModel]);

  const { notifications, spam } = useMemo(() => {
    if (!modelReady) return { notifications: unmuted, spam: [] as Notification[] };
    const spamIds = judgeSpam(unmuted, (pk, n) => isVouched(pk, n, moderation.follows, opponents));
    return {
      notifications: unmuted.filter((n) => !spamIds.has(n.id)),
      spam: unmuted.filter((n) => spamIds.has(n.id)),
    };
  }, [unmuted, modelReady, moderation.follows, opponents]);

  const unread = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);

  return {
    notifications,
    spam,
    unreadCount: unread,
    totalUnread: unread,
    markAllRead,
    markRead,
    clearNotifications,
  };
}
