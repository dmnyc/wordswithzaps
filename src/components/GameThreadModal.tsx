import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { nip19 } from "nostr-tools";
import Modal from "./Modal";
import UserAvatar from "./UserAvatar";
import { fetchProfile } from "../nostr/profiles";
import ThreadComposer from "./ThreadComposer";
import NoteLink from "./NoteLink";
import ProfileOverlay from "./ProfileOverlay";
import {
  fetchGameThreadPosts,
  getGameThreadAddress,
  publishShareMessage,
  publishThreadReply,
  type GameThreadContext,
  type GameThreadPost,
  type GameThreadState,
} from "../nostr/share";
import { isBlockLink, splitNoteContent, trimAroundBlocks } from "../utils/noteContent";
import { nostrClientById, noteLinkIn } from "../utils/nostrClients";
import { getDefaultNostrClient, subscribeAppSettings } from "../settings/appSettings";
import type { NostrProfile } from "../types/nostr";
import type { GameScorePreview } from "../utils/userGames";
import { getModeration, subscribeToModeration } from "../stores/moderationStore";
import "./GameThreadModal.css";

interface GameThreadModalProps {
  open: boolean;
  onClose: () => void;
  gameContext?: GameThreadContext;
  currentGameScore?: GameScorePreview | null;
  gameThread: GameThreadState | null;
  myPubkey: string;
  opponentPubkey?: string;
  onThreadUpdated: (thread: GameThreadState) => void;
  onToast?: (message: string, tone?: "success" | "error" | "info") => void;
}

type ThreadPostView = GameThreadPost & { pending?: boolean };


function formatWhen(createdAt: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - createdAt);
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(createdAt * 1000).toLocaleDateString();
}

function shortNpub(pubkey: string): string {
  try {
    const npub = nip19.npubEncode(pubkey);
    return `${npub.slice(0, 10)}…${npub.slice(-4)}`;
  } catch {
    return `${pubkey.slice(0, 8)}…`;
  }
}

export function GameThreadModal({
  open,
  onClose,
  gameContext,
  currentGameScore,
  gameThread,
  myPubkey,
  opponentPubkey,
  onThreadUpdated,
  onToast,
}: GameThreadModalProps) {
  const nostrClientId = useSyncExternalStore(subscribeAppSettings, getDefaultNostrClient);
  const { follows } = useSyncExternalStore(subscribeToModeration, getModeration);
  const [posts, setPosts] = useState<ThreadPostView[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<Record<string, NostrProfile | null>>(
    {},
  );
  const [replyTo, setReplyTo] = useState<ThreadPostView | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);
  const [profileFor, setProfileFor] = useState<string | null>(null);
  // Everyone in the thread, newest poster first, as the first @mention picks.
  const mentionCandidates = useMemo(() => {
    const order: string[] = [];
    for (const post of [...posts].reverse()) {
      if (post.pubkey !== myPubkey && !order.includes(post.pubkey)) order.push(post.pubkey);
    }
    if (opponentPubkey && !order.includes(opponentPubkey)) order.push(opponentPubkey);
    return order.map((pk) => profiles[pk]).filter((p): p is NostrProfile => !!p);
  }, [posts, profiles, myPubkey, opponentPubkey]);
  const requestedProfiles = useRef(new Set<string>());
  const mountedRef = useRef(true);
  const threadRef = useRef(gameThread);
  threadRef.current = gameThread;

  const load = useCallback(async () => {
    if (!gameContext) return;
    setLoading(true);
    setLoadError(null);
    try {
      const result = await fetchGameThreadPosts(gameContext, threadRef.current);
      setPosts((prev) => {
        // Keep optimistic posts the relays haven't returned yet.
        const ids = new Set(result.posts.map((p) => p.id));
        const stillPending = prev.filter((p) => p.pending && !ids.has(p.id));
        return [...result.posts, ...stillPending];
      });
      if (result.thread) onThreadUpdated(result.thread);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Couldn't load the thread");
    } finally {
      setLoading(false);
    }
  }, [gameContext, onThreadUpdated]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  // Fetch names and avatars for everyone in the thread, including mentions.
  useEffect(() => {
    const wanted = new Set<string>();
    for (const post of posts) {
      wanted.add(post.pubkey);
      for (const seg of splitNoteContent(post.content)) {
        if (seg.type === "mention") wanted.add(seg.pubkey);
      }
    }
    for (const pk of wanted) {
      if (requestedProfiles.current.has(pk)) continue;
      requestedProfiles.current.add(pk);
      fetchProfile(pk)
        .then((profile) => {
          if (mountedRef.current && profile) {
            setProfiles((prev) => ({ ...prev, [pk]: profile }));
          }
        })
        .catch(() => {});
    }
  }, [posts]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Opens at the newest post and stays there as posts, names and images load,
  // until you scroll up to read; scrolling back down (or posting) re-pins it.
  // The modal renders a moment after `open`, so this waits for the list.
  useEffect(() => {
    if (!open) return;
    pinnedRef.current = true;
    let scroller: HTMLElement | null = null;
    let observer: ResizeObserver | null = null;
    let frame = 0;
    // Where the view was last left. The scroll event from our own jump lands
    // a frame later, when names and images may have made the list taller, so
    // "far from the bottom" alone would read as you scrolling away. Only a
    // move up from where it was counts as leaving.
    let lastTop = 0;
    const onScroll = () => {
      if (!scroller) return;
      const top = scroller.scrollTop;
      if (scroller.scrollHeight - top - scroller.clientHeight < 48) pinnedRef.current = true;
      else if (top < lastTop - 4) pinnedRef.current = false;
      lastTop = top;
    };
    const stick = () => {
      if (!scroller || !pinnedRef.current) return;
      scroller.scrollTop = scroller.scrollHeight;
      lastTop = scroller.scrollTop;
    };
    const attach = () => {
      const end = listEndRef.current;
      scroller = end?.closest<HTMLElement>(".thread-scroll") ?? null;
      if (!end || !scroller) {
        frame = requestAnimationFrame(attach);
        return;
      }
      stick();
      scroller.addEventListener("scroll", onScroll, { passive: true });
      observer = new ResizeObserver(stick);
      for (const child of Array.from(scroller.children)) observer.observe(child);
    };
    attach();
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      scroller?.removeEventListener("scroll", onScroll);
    };
  }, [open]);

  const nameFor = (pubkey: string) => {
    if (pubkey === myPubkey) return "You";
    const p = profiles[pubkey];
    return p?.displayName || p?.name || shortNpub(pubkey);
  };

  const handlePost = useCallback(
    async (text: string) => {
      if (!gameContext) throw new Error("This game has no thread yet");
      let eventId: string | undefined;
      let relays: string[] = [];
      if (replyTo) {
        // Answer one post: it is the parent, its thread the root.
        const result = await publishThreadReply({
          text,
          parent: { id: replyTo.id, pubkey: replyTo.pubkey, tags: replyTo.tags },
          gameId: gameContext.gameId,
          gameAddress: getGameThreadAddress(gameContext.gameId, gameContext.playerOne),
        });
        eventId = result.eventId;
        relays = result.relays;
      } else {
        const result = await publishShareMessage({
          text,
          shareMode: "public-thread",
          recipientPubkey: opponentPubkey || "",
          gameContext,
          gameThread: threadRef.current,
        });
        if (result.thread) onThreadUpdated(result.thread);
        eventId = result.eventId;
        relays = result.relays ?? [];
      }
      if (eventId && relays.length > 0) {
        const posted: ThreadPostView = {
          id: eventId,
          pubkey: myPubkey,
          content: text,
          created_at: Math.floor(Date.now() / 1000),
          tags: [],
          pending: true,
        };
        // Your own post always scrolls into view.
        pinnedRef.current = true;
        setPosts((prev) =>
          prev.some((p) => p.id === posted.id) ? prev : [...prev, posted],
        );
        onToast?.("Replied in the game thread", "success");
      }
      return { relays };
    },
    [gameContext, myPubkey, onThreadUpdated, onToast, opponentPubkey, replyTo],
  );

  const rootId = gameThread?.rootEventId;
  const client = nostrClientById(nostrClientId);
  const rootLink = rootId
    ? noteLinkIn(client, {
        id: rootId,
        relays: gameThread?.relayHint ? [gameThread.relayHint] : undefined,
        author: gameThread?.rootAuthor,
      })
    : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Public game thread"
      className="game-thread-modal"
      footer={
        <ThreadComposer
          mentionCandidates={mentionCandidates}
          draftKey={`game_${gameContext?.gameId ?? "none"}${replyTo ? `_${replyTo.id}` : ""}`}
          placeholder={
            replyTo
              ? `Public reply to ${nameFor(replyTo.pubkey)}…`
              : posts.length
                ? "Public reply in the thread…"
                : "Start the public game thread…"
          }
          context={
            replyTo ? (
              <>
                Replying to <strong>{nameFor(replyTo.pubkey)}</strong>:{" "}
                {replyTo.content.slice(0, 80)}
              </>
            ) : undefined
          }
          onCancelContext={replyTo ? () => setReplyTo(null) : undefined}
          disabled={!gameContext}
          autoFocus={Boolean(replyTo)}
          onPost={handlePost}
          onPosted={() => setReplyTo(null)}
        />
      }
    >
      <div className="thread-toolbar">
        <span className="thread-count">
          {loading && posts.length === 0
            ? "Loading…"
            : `${posts.length} post${posts.length === 1 ? "" : "s"}`}
        </span>
        <div className="thread-toolbar-actions">
          {rootLink && (
            <a href={rootLink} target="_blank" rel="noopener noreferrer">
              Open in {client.name}
            </a>
          )}
          <button
            type="button"
            className="thread-refresh"
            onClick={() => void load()}
            disabled={loading}
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      <div className="thread-scroll">
        {loadError && <div className="thread-error">{loadError}</div>}

      {!loading && posts.length === 0 && !loadError && (
        <div className="thread-empty">
          No posts yet. When you share a move to the game thread, it shows up
          here, along with any replies.
        </div>
      )}

      <ol className="thread-list">
        {posts.map((post) => {
          const mine = post.pubkey === myPubkey;
          return (
            <li key={post.id} className={`thread-post${mine ? " mine" : ""}`}>
              <button
                type="button"
                className="thread-avatar-btn"
                aria-label={`View ${nameFor(post.pubkey)}'s profile`}
                title="View profile"
                onClick={() => setProfileFor(post.pubkey)}
              >
                <UserAvatar src={profiles[post.pubkey]?.picture} className="thread-avatar" />
              </button>
              <div className="thread-post-body">
                <div className="thread-post-meta">
                  <button
                    type="button"
                    className="thread-author"
                    onClick={() => setProfileFor(post.pubkey)}
                  >
                    {nameFor(post.pubkey)}
                  </button>
                  <span className="thread-when">
                    {post.pending ? "Posted" : formatWhen(post.created_at)}
                  </span>
                  {!post.pending && (
                    <button
                      type="button"
                      className={`thread-reply-btn${replyTo?.id === post.id ? " active" : ""}`}
                      onClick={() => setReplyTo(replyTo?.id === post.id ? null : post)}
                    >
                      Reply
                    </button>
                  )}
                </div>
                <div className="thread-content">
                  {trimAroundBlocks(splitNoteContent(post.content), isBlockLink).map((seg, i) =>
                    seg.type === "text" ? (
                      <span key={i}>{seg.text}</span>
                    ) : seg.type === "link" ? (
                      <NoteLink
                        key={i}
                        url={seg.url}
                        blur={post.pubkey !== myPubkey && !follows?.has(post.pubkey)}
                        currentGameId={gameContext?.gameId}
                        currentGameScore={currentGameScore}
                        resolveName={(pk) => profiles[pk]?.displayName || profiles[pk]?.name || undefined}
                      />
                    ) : (
                      <button
                        key={i}
                        type="button"
                        className="thread-mention"
                        onClick={() => setProfileFor(seg.pubkey)}
                      >
                        @{seg.pubkey === myPubkey ? "you" : nameFor(seg.pubkey)}
                      </button>
                    ),
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <div ref={listEndRef} />
      </div>
      {profileFor && (
        <ProfileOverlay
          pubkey={profileFor}
          profile={profiles[profileFor] ?? null}
          gameId={gameContext?.gameId}
          gameAddress={
            gameContext ? getGameThreadAddress(gameContext.gameId, gameContext.playerOne) : undefined
          }
          onClose={() => setProfileFor(null)}
        />
      )}
    </Modal>
  );
}

export default GameThreadModal;
