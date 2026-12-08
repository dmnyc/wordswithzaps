import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { nip19 } from "nostr-tools";
import Modal from "./Modal";
import UserAvatar from "./UserAvatar";
import { fetchProfile } from "../nostr/profiles";
import ThreadComposer from "./ThreadComposer";
import {
  fetchGameThreadPosts,
  getGameThreadAddress,
  publishShareMessage,
  publishThreadReply,
  type GameThreadContext,
  type GameThreadPost,
  type GameThreadState,
} from "../nostr/share";
import { splitNoteContent } from "../utils/noteContent";
import { nostrClientById, noteLinkIn } from "../utils/nostrClients";
import { getDefaultNostrClient, subscribeAppSettings } from "../settings/appSettings";
import type { NostrProfile } from "../types/nostr";
import "./GameThreadModal.css";

interface GameThreadModalProps {
  open: boolean;
  onClose: () => void;
  gameContext?: GameThreadContext;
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
  gameThread,
  myPubkey,
  opponentPubkey,
  onThreadUpdated,
  onToast,
}: GameThreadModalProps) {
  const nostrClientId = useSyncExternalStore(subscribeAppSettings, getDefaultNostrClient);
  const [posts, setPosts] = useState<ThreadPostView[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<Record<string, NostrProfile | null>>(
    {},
  );
  const [replyTo, setReplyTo] = useState<ThreadPostView | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);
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

  useEffect(() => {
    if (open) listEndRef.current?.scrollIntoView({ block: "end" });
  }, [open, posts.length]);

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
      title="Game thread"
      className="game-thread-modal"
      footer={
        <ThreadComposer
          draftKey={`game_${gameContext?.gameId ?? "none"}${replyTo ? `_${replyTo.id}` : ""}`}
          placeholder={
            replyTo
              ? `Reply to ${nameFor(replyTo.pubkey)}…`
              : posts.length
                ? "Reply in the thread…"
                : "Start the game thread…"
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
              <UserAvatar
                src={profiles[post.pubkey]?.picture}
                className="thread-avatar"
              />
              <div className="thread-post-body">
                <div className="thread-post-meta">
                  <span className="thread-author">{nameFor(post.pubkey)}</span>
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
                  {splitNoteContent(post.content).map((seg, i) =>
                    seg.type === "text" ? (
                      <span key={i}>{seg.text}</span>
                    ) : seg.type === "link" ? (
                      <a
                        key={i}
                        href={seg.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {seg.url.replace(/^https?:\/\//, "")}
                      </a>
                    ) : (
                      <span key={i} className="thread-mention">
                        @{seg.pubkey === myPubkey ? "you" : nameFor(seg.pubkey)}
                      </span>
                    ),
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <div ref={listEndRef} />
    </Modal>
  );
}

export default GameThreadModal;
