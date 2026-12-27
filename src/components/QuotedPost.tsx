/** A quoted post as a card: who wrote it, its words and its first image. */
import { useEffect, useRef, useState } from "react";
import { TbArrowDown, TbArrowUp, TbX } from "react-icons/tb";
import { nameOf, shortNpub, useProfile } from "../hooks/useProfile";
import {
  fetchQuotedPost,
  getCachedQuotedPost,
  type QuotedPost as Post,
} from "../nostr/quotedPost";
import { splitQuotes } from "../composer/quote";
import { mediaKind, splitNoteContent } from "../utils/noteContent";
import { secureImageUrl } from "../utils/secureUrl";
import { shortLinkLabel } from "../utils/shareUrl";
import UserAvatar from "./UserAvatar";
import "./QuotedPost.css";

export function MentionName({ pubkey }: { pubkey: string }) {
  const profile = useProfile(pubkey);
  return <span className="nc-mention">@{nameOf(profile) || shortNpub(pubkey)}</span>;
}

function PostAuthor({ pubkey }: { pubkey: string }) {
  const profile = useProfile(pubkey);
  return (
    <>
      <UserAvatar src={profile?.picture} className="qp-avatar" />
      <span className="qp-name">{nameOf(profile) || shortNpub(pubkey)}</span>
    </>
  );
}

function PostBody({ post, compact }: { post: Post; compact: boolean }) {
  const [imageFailed, setImageFailed] = useState(false);
  const tag = (name: string) => post.tags.find((t) => t[0] === name)?.[1]?.trim();
  // An article is its title, summary and cover rather than its opening lines.
  const title = tag("title");
  const segments = splitNoteContent(
    title
      ? (tag("summary") ?? "")
      : splitQuotes(post.content)
          .map((part) => (part.type === "text" ? part.text : " "))
          .join(""),
  );
  const image = secureImageUrl(
    title
      ? tag("image")
      : segments.flatMap((s) => (s.type === "link" && mediaKind(s.url) === "image" ? s.url : []))[0],
  );
  const words = segments
    .filter((s) => s.type !== "link" || mediaKind(s.url) === null)
    .map((s) => (s.type === "text" ? { ...s, text: s.text.replace(/\s*\n\s*/g, "\n") } : s));
  const hasWords = words.some((s) => s.type !== "text" || s.text.trim());
  return (
    <>
      {title && <strong className="qp-title">{title}</strong>}
      {hasWords && (
        <p className="qp-text">
          {words.map((s, i) =>
            s.type === "mention" ? (
              <MentionName key={i} pubkey={s.pubkey} />
            ) : (
              <span key={i}>{s.type === "link" ? shortLinkLabel(s.url) : s.text}</span>
            ),
          )}
        </p>
      )}
      {image && !imageFailed && (!compact || (!hasWords && !title)) && (
        <img
          className="qp-image"
          src={image}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
        />
      )}
    </>
  );
}

export interface QuoteControls {
  /** Set when there are images to trade places with. */
  onMove?: () => void;
  first: boolean;
  onRemove: () => void;
  disabled: boolean;
}

export default function QuotedPost({
  quoteRef,
  controls,
}: {
  quoteRef: string;
  /** In the composer: shorter, with buttons to move and remove it. */
  controls?: QuoteControls;
}) {
  const [post, setPost] = useState<Post | null | undefined>(() => getCachedQuotedPost(quoteRef));
  useEffect(() => {
    let live = true;
    setPost(getCachedQuotedPost(quoteRef));
    fetchQuotedPost(quoteRef)
      .catch(() => null)
      .then((p) => {
        if (live) setPost(p);
      });
    return () => {
      live = false;
    };
  }, [quoteRef]);

  // Moving the card moves its button on the page; the keyboard stays on it.
  const moveRef = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  const first = controls?.first;
  useEffect(() => {
    if (moved.current) moveRef.current?.focus({ preventScroll: true });
    moved.current = false;
  }, [first]);
  const moveLabel = first ? "Move below images" : "Move above images";

  return (
    <div className={`qp-card${controls ? " compact" : ""}`} aria-label="Quoted post" role="group">
      <div className="qp-head">
        {post ? (
          <PostAuthor pubkey={post.pubkey} />
        ) : (
          <span className="qp-status">
            {post === undefined ? "Loading post…" : "Post not found, but it will still be linked"}
          </span>
        )}
        {controls && (
          <span className="qp-controls">
            {controls.onMove && (
              <button
                ref={moveRef}
                type="button"
                aria-label={moveLabel}
                title={moveLabel}
                disabled={controls.disabled}
                onClick={() => {
                  moved.current = true;
                  controls.onMove?.();
                }}
              >
                {first ? <TbArrowDown aria-hidden /> : <TbArrowUp aria-hidden />}
              </button>
            )}
            <button
              type="button"
              aria-label="Remove quoted post"
              title="Remove"
              disabled={controls.disabled}
              onClick={controls.onRemove}
            >
              <TbX aria-hidden />
            </button>
          </span>
        )}
      </div>
      {post && <PostBody post={post} compact={Boolean(controls)} />}
    </div>
  );
}
