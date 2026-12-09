import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useNotifications } from "../hooks/useNotifications";
import { fetchProfile } from "../nostr/profiles";
import { getCurrentUser } from "../nostr/client";
import { publishThreadReply } from "../nostr/share";
import type { NostrProfile } from "../types/nostr";
import type { Notification } from "../stores/notificationStore";
import {
  filterNotifications,
  groupNotifications,
  NOTIFICATION_FILTERS,
  saveNotificationFilter,
  savedNotificationFilter,
  type NotificationFilter,
  type NotificationGroup,
} from "../utils/notificationGroups";
import { isMutedNotification } from "../utils/mute";
import { getModeration, subscribeToModeration } from "../stores/moderationStore";
import { isBlockLink, splitNoteContent, trimAroundBlocks } from "../utils/noteContent";
import UserAvatar from "./UserAvatar";
import ThreadComposer from "./ThreadComposer";
import NoteLink from "./NoteLink";
import NoteZapForm from "./NoteZapForm";
import {
  TbArrowsMaximize,
  TbArrowsMinimize,
  TbX,
  TbBolt,
  TbBoltFilled, TbHeart, TbHeartFilled, TbMessageCircle, TbMessageCircleFilled } from "react-icons/tb";
import { QUICK_REACTIONS, publishReaction } from "../nostr/reactions";
import {
  forgetReaction,
  getNoteActions,
  recordReaction,
  subscribeToNoteActions,
} from "../stores/noteActionsStore";
import ProfileOverlay from "./ProfileOverlay";
import ZapKindBadge from "./ZapKindBadge";
import { opponentsOf, zapKindOf } from "../utils/zapKind";
import "./NotificationPanel.css";

/** Items shown per person before "Show all". */
const COLLAPSED_ITEMS = 3;

interface NotificationPanelProps {
  className?: string;
  /**
   * "sheet" fills the screen on phones and adds a Close bar at the bottom;
   * "expanded" is the large desktop overlay.
   */
  variant?: "dropdown" | "sheet" | "expanded";
  /** Switch between the dropdown and the expanded overlay (desktop). */
  onToggleExpanded?: () => void;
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
  onToggleExpanded,
}: NotificationPanelProps) {
  const { notifications: unfiltered, spam: spamUnfiltered, markAllRead } = useNotifications();
  const { mute, follows } = useSyncExternalStore(subscribeToModeration, getModeration);
  const [profileFor, setProfileFor] = useState<string | null>(null);
  const [showSpam, setShowSpam] = useState(false);
  const [filter, setFilter] = useState<NotificationFilter>(savedNotificationFilter);
  const pickFilter = (f: NotificationFilter) => {
    setFilter(f);
    saveNotificationFilter(f);
  };
  const [profiles, setProfiles] = useState<Map<string, NostrProfile>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // One open tray at a time under a post: the reply box, the reactions, or
  // the zap form (as in Sidecar).
  const [openAction, setOpenAction] = useState<{ id: string; kind: "reply" | "react" | "zap" } | null>(
    null,
  );
  const [actionError, setActionError] = useState<{ id: string; text: string } | null>(null);
  const inFlight = useRef<Set<string>>(new Set());
  const myPubkey = getCurrentUser()?.pubkey;
  const noteActions = useSyncExternalStore(subscribeToNoteActions, () => getNoteActions(myPubkey));
  const toggleAction = (id: string, kind: "reply" | "react" | "zap") => {
    setActionError(null);
    setOpenAction((cur) => (cur?.id === id && cur.kind === kind ? null : { id, kind }));
  };
  // Shown at once and taken back if no relay accepts it.
  const react = (n: Notification, emoji: string) => {
    if (!myPubkey || !n.eventId) return;
    const eventId = n.eventId;
    recordReaction(myPubkey, eventId, emoji);
    setOpenAction(null);
    publishReaction({ id: eventId, pubkey: n.fromPubkey, relay: n.relay }, emoji).catch((err) => {
      forgetReaction(myPubkey, eventId);
      setActionError({ id: n.id, text: err instanceof Error ? err.message : "Reaction failed" });
    });
  };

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

  const shown = useMemo(() => filterNotifications(notifications, filter), [notifications, filter]);
  const shownSpam = useMemo(() => filterNotifications(spam, filter), [spam, filter]);
  const groups = useMemo(() => groupNotifications(shown), [shown]);
  // Re-read with the notifications: the lobby's game list may have grown.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const opponents = useMemo(() => opponentsOf(myPubkey), [myPubkey, notifications]);
  const spamGroups = useMemo(() => groupNotifications(shownSpam), [shownSpam]);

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

  // Links in likely spam stay plain text and its media never loads: bait is
  // what that group is for.
  // Media from anyone you don't follow is blurred until you tap it.
  const renderContent = (content: string, linkify: boolean, author: string) =>
    trimAroundBlocks(splitNoteContent(content), (url) => linkify && isBlockLink(url)).map((seg, i) =>
      seg.type === "text" ? (
        <span key={i}>{seg.text}</span>
      ) : seg.type === "link" ? (
        <NoteLink
          key={i}
          url={seg.url}
          linkify={linkify}
          showMedia={linkify}
          blur={author !== myPubkey && !follows?.has(author)}
          onOpenGame={onOpenGame ? (gameId) => openGame(gameId, author) : undefined}
          resolveName={nameOf}
        />
      ) : (
        <button
          key={i}
          type="button"
          className="notification-mention"
          onClick={() => setProfileFor(seg.pubkey)}
        >
          @{nameFor(seg.pubkey)}
        </button>
      ),
    );

  const renderItem = (n: Notification, groupGameId: string | undefined, isSpam: boolean) => {
    // Reply, react and zap: game thread posts only, and not in likely spam.
    const canReply = n.type === "thread" && !!n.eventId && !!myPubkey && !isSpam;
    const showOpenGame = !!(n.gameId && n.gameId !== groupGameId && onOpenGame);
    const open = openAction?.id === n.id ? openAction.kind : null;
    const who = nameFor(n.fromPubkey);
    const reacted = n.eventId ? noteActions.reactions[n.eventId] : undefined;
    const zapped = n.eventId ? (noteActions.zaps[n.eventId] ?? 0) : 0;
    return (
      <li key={n.id} className={`notification-item ${n.type}${n.read ? "" : " unread"}`}>
        <div className="notification-item-row">
          {n.type === "zap" ? (
            <span className="notification-item-zap">
              <span className="notification-item-amount">
                <span className="notification-item-bolt" aria-hidden="true">
                  {"⚡"}
                </span>
                {(n.amount ?? 0).toLocaleString()}
                <span className="notification-item-unit">sats</span>
              </span>
              <ZapKindBadge kind={zapKindOf({ gameId: n.gameId, pubkey: n.fromPubkey }, opponents)} />
            </span>
          ) : (
            <span className="notification-item-kind">Posted in your game</span>
          )}
          <span className="notification-item-time">{formatTime(n.createdAt)}</span>
        </div>
        {n.content?.trim() && (
          <div className="notification-item-comment">{renderContent(n.content.trim(), !isSpam, n.fromPubkey)}</div>
        )}
        {(canReply || showOpenGame) && (
          <div className="notification-item-actions">
            {canReply && (
              <>
                <button
                  type="button"
                  className={`notification-action icon${open === "reply" ? " active" : ""}`}
                  aria-expanded={open === "reply"}
                  aria-label={`Reply to ${who}`}
                  title="Reply"
                  onClick={() => toggleAction(n.id, "reply")}
                >
                  {open === "reply" ? <TbMessageCircleFilled /> : <TbMessageCircle />}
                </button>
                <button
                  type="button"
                  className={`notification-action icon${reacted ? " reacted" : ""}${open === "react" ? " active" : ""}`}
                  aria-expanded={open === "react"}
                  aria-label={reacted ? `You reacted ${reacted}. React again` : "React"}
                  title={reacted ? `You reacted ${reacted}` : "React"}
                  onClick={() => toggleAction(n.id, "react")}
                >
                  {reacted ? <TbHeartFilled /> : <TbHeart />}
                  {reacted && reacted !== "❤️" && reacted !== "+" && (
                    <span className="notification-action-emoji">{reacted}</span>
                  )}
                </button>
                <button
                  type="button"
                  className={`notification-action icon${zapped ? " zapped" : ""}${open === "zap" ? " active" : ""}`}
                  aria-expanded={open === "zap"}
                  aria-label={zapped ? `You zapped ${zapped} sats. Zap again` : `Zap ${who}`}
                  title={zapped ? `You zapped this ${zapped.toLocaleString()} sats` : "Zap"}
                  onClick={() => toggleAction(n.id, "zap")}
                >
                  {zapped ? <TbBoltFilled /> : <TbBolt />}
                  {zapped > 0 && <span className="notification-action-count">{zapped.toLocaleString()}</span>}
                </button>
              </>
            )}
            {showOpenGame && (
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
        {actionError?.id === n.id && <p className="notification-action-error">{actionError.text}</p>}
        {open === "react" && (
          <div className="notification-reactions" role="group" aria-label="Reactions">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className={`notification-reaction${reacted === emoji ? " mine" : ""}`}
                aria-label={`React ${emoji}`}
                onClick={() => react(n, emoji)}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
        {open === "zap" && myPubkey && n.eventId && (
          <div className="notification-reply">
            <NoteZapForm
              myPubkey={myPubkey}
              recipientPubkey={n.fromPubkey}
              recipientName={who}
              eventId={n.eventId}
              gameId={n.gameId}
              gameAddress={n.gameAddress}
              onDone={() => setOpenAction(null)}
            />
          </div>
        )}
        {open === "reply" && (
          <div className="notification-reply">
            <ThreadComposer
              mentionCandidates={[
                ...(profiles.get(n.fromPubkey) ? [profiles.get(n.fromPubkey)!] : []),
                ...Array.from(profiles.values()).filter(
                  (p) => p.pubkey !== n.fromPubkey && p.pubkey !== myPubkey,
                ),
              ]}
              draftKey={`notif_${n.eventId}`}
              placeholder={`Public reply to ${who}…`}
              autoFocus
              onPost={reply(n)}
              onPosted={() => setOpenAction(null)}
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
          <button
            type="button"
            className="notification-avatar-btn"
            title={`View ${name}'s profile`}
            aria-label={`View ${name}'s profile`}
            onClick={() => setProfileFor(g.pubkey)}
          >
            <UserAvatar
              src={profiles.get(g.pubkey)?.picture}
              className="notification-avatar-img"
            />
          </button>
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
      className={`notification-panel${variant === "dropdown" ? "" : ` ${variant}`}${className ? ` ${className}` : ""}`}
      data-origin={variant === "dropdown" ? "top-right" : "top-center"}
      role={variant === "dropdown" ? undefined : "dialog"}
      aria-modal={variant === "expanded" ? true : undefined}
      aria-label={variant === "dropdown" ? undefined : "Notifications"}
    >
      <div className="notification-panel-header">
        <span className="notification-panel-title">Notifications</span>
        {onToggleExpanded && (
          <div className="notification-panel-tools">
            <button
              type="button"
              className="notification-panel-tool"
              onClick={onToggleExpanded}
              title={variant === "expanded" ? "Shrink to a dropdown" : "Expand"}
              aria-label={variant === "expanded" ? "Shrink notifications" : "Expand notifications"}
            >
              {variant === "expanded" ? <TbArrowsMinimize /> : <TbArrowsMaximize />}
            </button>
            {variant === "expanded" && (
              <button
                type="button"
                className="notification-panel-tool"
                onClick={onClose}
                title="Close"
                aria-label="Close notifications"
              >
                <TbX />
              </button>
            )}
          </div>
        )}
      </div>

      {(notifications.length > 0 || spam.length > 0) && (
        <div className="notification-filters" role="tablist" aria-label="Show">
          {NOTIFICATION_FILTERS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              className={`notification-filter${filter === id ? " active" : ""}`}
              onClick={() => pickFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {groups.length === 0 && spamGroups.length === 0 ? (
        <div className="notification-panel-empty">
          {notifications.length === 0 && spam.length === 0
            ? "Zaps and replies from your games show up here."
            : filter === "zaps"
              ? "No zaps yet."
              : "Nothing from your games yet."}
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
                {shownSpam.length} likely spam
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

      {profileFor &&
        (() => {
          // Zaps from the card are tagged with your game with them, if any.
          const item = notifications.find((x) => x.fromPubkey === profileFor && x.gameId);
          return (
            <ProfileOverlay
              pubkey={profileFor}
              profile={profiles.get(profileFor) ?? null}
              gameId={item?.gameId}
              gameAddress={item?.gameAddress}
              onClose={() => setProfileFor(null)}
            />
          );
        })()}
    </div>
  );
}
