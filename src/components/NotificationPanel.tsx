import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useNotifications } from "../hooks/useNotifications";
import { fetchProfile } from "../nostr/profiles";
import { getCurrentUser } from "../nostr/client";
import { publishThreadReply } from "../nostr/share";
import type { NostrProfile } from "../types/nostr";
import type { Notification } from "../stores/notificationStore";
import { groupNotifications, type NotificationGroup } from "../utils/notificationGroups";
import { isMutedNotification } from "../utils/mute";
import { getModeration, subscribeToModeration } from "../stores/moderationStore";
import { splitNoteContent } from "../utils/noteContent";
import UserAvatar from "./UserAvatar";
import ThreadComposer from "./ThreadComposer";
import "./NotificationPanel.css";

/** Items shown per person before "Show all". */
const COLLAPSED_ITEMS = 3;

interface NotificationPanelProps {
  className?: string;
  /** "sheet" fills the screen on phones and adds a Close bar at the bottom. */
  variant?: "dropdown" | "sheet";
  onClose: () => void;
  /** Open a game with the person the notification came from. */
  onOpenGame?: (gameId: string, opponentPubkey: string) => void;
}

function formatTime(timestamp: number): string {
  return new Date(timestamp * 1000).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

function shortKey(pubkey: string): string {
  return pubkey.slice(0, 8) + "…";
}

export default function NotificationPanel({
  className,
  variant = "dropdown",
  onClose,
  onOpenGame,
}: NotificationPanelProps) {
  const { notifications: unfiltered, spam: spamUnfiltered, markAllRead } = useNotifications();
  const { mute } = useSyncExternalStore(subscribeToModeration, getModeration);
  const [showSpam, setShowSpam] = useState(false);
  const [profiles, setProfiles] = useState<Map<string, NostrProfile>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const inFlight = useRef<Set<string>>(new Set());
  const myPubkey = getCurrentUser()?.pubkey;

  // Opening the panel counts as reading everything in it.
  useEffect(() => {
    const timer = setTimeout(markAllRead, 500);
    return () => clearTimeout(timer);
  }, [markAllRead]);

  // Word mutes also match the sender's display name, once their profile has
  // loaded (Sidecar prunes these late matches the same way).
  const nameOf = (pubkey: string) => {
    const p = profiles.get(pubkey);
    return p?.displayName || p?.name || undefined;
  };
  const notifications = useMemo(
    () =>
      mute.words.length
        ? unfiltered.filter((n) => !isMutedNotification(mute, n, nameOf(n.fromPubkey)))
        : unfiltered,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [unfiltered, mute, profiles],
  );
  const spam = useMemo(
    () =>
      mute.words.length
        ? spamUnfiltered.filter((n) => !isMutedNotification(mute, n, nameOf(n.fromPubkey)))
        : spamUnfiltered,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [spamUnfiltered, mute, profiles],
  );

  const groups = useMemo(() => groupNotifications(notifications), [notifications]);
  const spamGroups = useMemo(() => groupNotifications(spam), [spam]);

  // Senders, plus anyone mentioned in a post.
  const wantedKey = useMemo(() => {
    const wanted = new Set<string>();
    for (const n of [...unfiltered, ...spamUnfiltered]) {
      wanted.add(n.fromPubkey);
      if (n.type === "thread" && n.content) {
        for (const seg of splitNoteContent(n.content)) {
          if (seg.type === "mention") wanted.add(seg.pubkey);
        }
      }
    }
    return [...wanted].join(",");
  }, [unfiltered, spamUnfiltered]);

  useEffect(() => {
    const missing = wantedKey
      .split(",")
      .filter((pk) => pk && !profiles.has(pk) && !inFlight.current.has(pk));
    if (missing.length === 0) return;
    missing.forEach((pk) => inFlight.current.add(pk));
    Promise.all(missing.map((pk) => fetchProfile(pk))).then((results) => {
      missing.forEach((pk) => inFlight.current.delete(pk));
      const found = new Map<string, NostrProfile>();
      results.forEach((profile, i) => {
        if (profile) found.set(missing[i], profile);
      });
      if (found.size > 0) {
        setProfiles((prev) => {
          const next = new Map(prev);
          found.forEach((p, pk) => next.set(pk, p));
          return next;
        });
      }
    });
    // Only refetch when the set of people changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedKey]);

  const nameFor = (pubkey: string) => {
    if (pubkey === myPubkey) return "you";
    const p = profiles.get(pubkey);
    return p?.displayName || p?.name || shortKey(pubkey);
  };

  const openGame = (gameId: string, pubkey: string) => {
    onOpenGame?.(gameId, pubkey);
    onClose();
  };

  const toggleExpanded = (pubkey: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(pubkey)) next.delete(pubkey);
      else next.add(pubkey);
      return next;
    });

  const reply = (n: Notification) => (text: string) =>
    publishThreadReply({
      text,
      parent: {
        id: n.eventId ?? "",
        pubkey: n.fromPubkey,
        tags: n.tags ?? [],
        relay: n.relay,
      },
      gameId: n.gameId,
      gameAddress: n.gameAddress,
    }).then(({ relays }) => ({ relays }));

  // Links in likely spam stay plain text: bait is what that group is for.
  const renderContent = (content: string, linkify: boolean) =>
    splitNoteContent(content).map((seg, i) =>
      seg.type === "text" ? (
        <span key={i}>{seg.text}</span>
      ) : seg.type === "link" && !linkify ? (
        <span key={i}>{seg.url}</span>
      ) : seg.type === "link" ? (
        <a key={i} href={seg.url} target="_blank" rel="noopener noreferrer">
          {seg.url.replace(/^https?:\/\//, "")}
        </a>
      ) : (
        <span key={i} className="notification-mention">
          @{nameFor(seg.pubkey)}
        </span>
      ),
    );

  const renderItem = (n: Notification, groupGameId: string | undefined, isSpam: boolean) => {
    const canReply = n.type === "thread" && !!n.eventId;
    const isReplying = replyingTo === n.id;
    return (
      <li key={n.id} className={`notification-item ${n.type}${n.read ? "" : " unread"}`}>
        <div className="notification-item-row">
          {n.type === "zap" ? (
            <span className="notification-item-amount">
              <span className="notification-item-bolt" aria-hidden="true">
                {"⚡"}
              </span>
              {(n.amount ?? 0).toLocaleString()}
              <span className="notification-item-unit">sats</span>
            </span>
          ) : (
            <span className="notification-item-kind">Posted in your game</span>
          )}
          <span className="notification-item-time">{formatTime(n.createdAt)}</span>
        </div>
        {n.content?.trim() && (
          <div className="notification-item-comment">{renderContent(n.content.trim(), !isSpam)}</div>
        )}
        {(canReply || (n.gameId && n.gameId !== groupGameId && onOpenGame)) && (
          <div className="notification-item-actions">
            {canReply && (
              <button
                type="button"
                className="notification-action"
                aria-expanded={isReplying}
                onClick={() => setReplyingTo(isReplying ? null : n.id)}
              >
                {isReplying ? "Cancel reply" : "Reply"}
              </button>
            )}
            {n.gameId && n.gameId !== groupGameId && onOpenGame && (
              <button
                type="button"
                className="notification-action"
                onClick={() => openGame(n.gameId!, n.fromPubkey)}
              >
                Open game
              </button>
            )}
          </div>
        )}
        {isReplying && (
          <div className="notification-reply">
            <ThreadComposer
              draftKey={`notif_${n.eventId}`}
              placeholder={`Reply to ${nameFor(n.fromPubkey)}`}
              autoFocus
              onPost={reply(n)}
              onPosted={() => setReplyingTo(null)}
            />
          </div>
        )}
      </li>
    );
  };

  const renderGroup = (g: NotificationGroup, isSpam = false) => {
    const name = nameFor(g.pubkey);
    const gameId = g.gameIds[0];
    const isExpanded = expanded.has(g.pubkey);
    let budget = isExpanded ? Infinity : COLLAPSED_ITEMS;
    const summary = [
      g.zapCount > 0 &&
        `⚡ ${g.zapTotal.toLocaleString()} sats`,
      g.postCount > 0 && `${g.postCount} ${g.postCount === 1 ? "post" : "posts"}`,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <section key={g.pubkey} className="notification-group" aria-label={name}>
        <header className="notification-group-header">
          <UserAvatar
            src={profiles.get(g.pubkey)?.picture}
            className="notification-avatar-img"
          />
          <div className="notification-group-who">
            <span className="notification-item-name">{name}</span>
            <span className="notification-group-summary">{summary}</span>
          </div>
          {g.unread > 0 && <span className="notification-unread-dot" />}
          {gameId && onOpenGame && (
            <button
              type="button"
              className="notification-open-game"
              onClick={() => openGame(gameId, g.pubkey)}
            >
              Open game
            </button>
          )}
        </header>
        {g.days.map((day) => {
          if (budget <= 0) return null;
          const shown = day.items.slice(0, budget);
          budget -= shown.length;
          return (
            <div key={day.label} className="notification-day">
              <div className="notification-day-label">{day.label}</div>
              <ul className="notification-day-items">
                {shown.map((n) => renderItem(n, gameId, isSpam))}
              </ul>
            </div>
          );
        })}
        {g.items.length > COLLAPSED_ITEMS && (
          <button
            type="button"
            className="notification-show-all"
            onClick={() => toggleExpanded(g.pubkey)}
          >
            {isExpanded ? "Show less" : `Show all ${g.items.length}`}
          </button>
        )}
      </section>
    );
  };

  return (
    <div
      className={`notification-panel${variant === "sheet" ? " sheet" : ""}${className ? ` ${className}` : ""}`}
      data-origin={variant === "sheet" ? "top-center" : "top-right"}
      role={variant === "sheet" ? "dialog" : undefined}
      aria-label={variant === "sheet" ? "Notifications" : undefined}
    >
      <div className="notification-panel-header">
        <span className="notification-panel-title">Notifications</span>
      </div>

      {groups.length === 0 && spamGroups.length === 0 ? (
        <div className="notification-panel-empty">
          Zaps and replies from your games show up here.
        </div>
      ) : (
        <div className="notification-panel-list">
          {groups.map((g) => renderGroup(g))}
          {spamGroups.length > 0 && (
            <div className="notification-spam">
              <button
                type="button"
                className="notification-spam-toggle"
                aria-expanded={showSpam}
                onClick={() => setShowSpam((v) => !v)}
              >
                {spam.length} likely spam
                <span aria-hidden="true">{showSpam ? " ▾" : " ▸"}</span>
              </button>
              {showSpam && spamGroups.map((g) => renderGroup(g, true))}
            </div>
          )}
        </div>
      )}

      {variant === "sheet" && (
        <div className="notification-panel-close-bar">
          <button type="button" className="notification-panel-close" onClick={onClose}>
            Close
          </button>
        </div>
      )}
    </div>
  );
}
