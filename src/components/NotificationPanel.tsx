import { useEffect, useRef, useState } from "react";
import { useNotifications } from "../hooks/useNotifications";
import { fetchProfile } from "../nostr/profiles";
import type { NostrProfile } from "../types/nostr";
import type { Notification } from "../stores/notificationStore";
import UserAvatar from "./UserAvatar";
import "./NotificationPanel.css";

const MAX_PREVIEW = 50;

interface NotificationPanelProps {
  className?: string;
  /** "sheet" fills the screen on phones and adds a Close bar at the bottom. */
  variant?: "dropdown" | "sheet";
  onClose: () => void;
}

function formatTime(timestamp: number): string {
  const now = Math.floor(Date.now() / 1000);
  const diff = now - timestamp;
  if (diff < 60) return "now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d`;
  return new Date(timestamp * 1000).toLocaleDateString();
}

function getMessage(notification: Notification): string {
  const sats = notification.amount;
  return sats ? `zapped you ${sats.toLocaleString()} sats` : "zapped you";
}

export default function NotificationPanel({
  className,
  variant = "dropdown",
  onClose,
}: NotificationPanelProps) {
  const { notifications, markAllRead } = useNotifications();
  const [profiles, setProfiles] = useState<Map<string, NostrProfile>>(
    new Map(),
  );
  const inFlight = useRef<Set<string>>(new Set());
  // Auto-mark read after 500ms
  useEffect(() => {
    const timer = setTimeout(markAllRead, 500);
    return () => clearTimeout(timer);
  }, [markAllRead]);

  // Fetch profiles for all notification senders
  const notifPubkeys = [...new Set(notifications.map((n) => n.fromPubkey))];
  const notifPubkeysKey = notifPubkeys.join(",");
  useEffect(() => {
    const missing = notifPubkeys.filter(
      (pk) => !profiles.has(pk) && !inFlight.current.has(pk),
    );
    if (missing.length === 0) return;

    // Mark as in-flight to prevent duplicate fetches
    missing.forEach((pk) => inFlight.current.add(pk));

    Promise.all(missing.map((pk) => fetchProfile(pk))).then((results) => {
      // Clear in-flight
      missing.forEach((pk) => inFlight.current.delete(pk));

      const newProfiles = new Map<string, NostrProfile>();
      results.forEach((profile, i) => {
        if (profile) newProfiles.set(missing[i], profile);
      });
      if (newProfiles.size > 0) {
        setProfiles((prev) => {
          const next = new Map(prev);
          newProfiles.forEach((p, pk) => next.set(pk, p));
          return next;
        });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notifPubkeysKey]);

  const displayed = notifications.slice(0, MAX_PREVIEW);

  return (
    <div
      className={`notification-panel${variant === "sheet" ? " sheet" : ""}${className ? ` ${className}` : ""}`}
      data-origin={variant === "sheet" ? "top-center" : "top-right"}
      role={variant === "sheet" ? "dialog" : undefined}
      aria-label={variant === "sheet" ? "Zaps" : undefined}
    >
      <div className="notification-panel-header">
        <span className="notification-panel-title">Zaps</span>
      </div>

      {displayed.length === 0 ? (
        <div className="notification-panel-empty">
          No zaps yet
        </div>
      ) : (
        <div className="notification-panel-list">
          {displayed.map((n) => {
            const profile = profiles.get(n.fromPubkey);
            const displayName =
              profile?.displayName ||
              profile?.name ||
              n.fromPubkey.slice(0, 8) + "...";
            const picture = profile?.picture;

            return (
              <button
                key={n.id}
                className={`notification-item ${n.read ? "" : "unread"}`}
                onClick={onClose}
              >
                <div className="notification-item-avatar">
                  <UserAvatar
                    src={picture}
                    className="notification-avatar-img"
                  />
                  <span className="notification-type-badge">
                    {"\u26A1"}
                  </span>
                </div>
                <div className="notification-item-body">
                  <div className="notification-item-top">
                    <span className="notification-item-name">
                      {displayName}
                    </span>
                    <span className="notification-item-time">
                      {formatTime(n.createdAt)}
                    </span>
                  </div>
                  <div className="notification-item-message">
                    {getMessage(n)}
                  </div>
                  {n.amount && (
                    <div className="notification-item-zap-amount">
                      {n.amount.toLocaleString()} sats
                    </div>
                  )}
                  {n.content && (
                    <div className="notification-item-preview">
                      {n.content.length > 60
                        ? n.content.slice(0, 60) + "..."
                        : n.content}
                    </div>
                  )}
                </div>
                {!n.read && <span className="notification-unread-dot" />}
              </button>
            );
          })}
        </div>
      )}

      {variant === "sheet" && (
        <div className="notification-panel-close-bar">
          <button
            type="button"
            className="notification-panel-close"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      )}
    </div>
  );
}
