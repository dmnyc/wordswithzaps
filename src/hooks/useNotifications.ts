import { useSyncExternalStore } from "react";
import {
  getNotifications,
  getUnreadCount,
  markAllRead,
  markRead,
  clearNotifications,
  subscribeToNotificationStore,
} from "../stores/notificationStore";
import type { Notification } from "../stores/notificationStore";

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

export function useNotifications(): {
  notifications: Notification[];
  unreadCount: number;
  totalUnread: number;
  markAllRead: () => void;
  markRead: (id: string) => void;
  clearNotifications: () => void;
} {
  const snapshot = useSyncExternalStore(subscribeToNotificationStore, getSnapshot);

  return {
    notifications: snapshot.notifications,
    unreadCount: snapshot.unreadCount,
    totalUnread: snapshot.unreadCount,
    markAllRead,
    markRead,
    clearNotifications,
  };
}
