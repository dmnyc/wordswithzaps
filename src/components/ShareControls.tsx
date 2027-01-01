import { useRef } from "react";
import { nip19 } from "nostr-tools";
import { TbPhotoPlus, TbX } from "react-icons/tb";
import { getShareWith } from "../settings/appSettings";
import { MEDIA_SLOT } from "../nostr/moveCardPost";
import type { ShareMode } from "../nostr/share";
import { displayUrl } from "../utils/displayUrl";
import "./ShareControls.css";

/**
 * Turn-time sharing is either a post in the game's thread (the first share
 * starts the thread, later ones reply to it) or nothing at all.
 */
export const TURN_SHARE_OPTIONS: { value: ShareMode; label: string }[] = [
  { value: "public-thread", label: "Post to game thread" },
  { value: "none", label: "Don't share" },
];

/** What turns against this player start with. */
export function savedTurnShareMode(myPubkey?: string, opponentPubkey?: string): ShareMode {
  return getShareWith(myPubkey, opponentPubkey) ? "public-thread" : "none";
}

export function ShareToggle({
  value,
  onChange,
  disabled,
}: {
  value: ShareMode;
  onChange: (mode: ShareMode) => void;
  disabled?: boolean;
}) {
  return (
    <div className="share-toggle" role="radiogroup" aria-label="Share">
      {TURN_SHARE_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className={`share-toggle-option${value === option.value ? " active" : ""}`}
          onClick={() => onChange(option.value)}
          disabled={disabled}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

const URL_PATTERN = /(https?:\/\/\S+)/;

/** Post preview text with any link shown as a compact card instead of a long URL. */
export function SharePreviewBody({
  text,
  contentClassName,
}: {
  text: string;
  contentClassName: string;
}) {
  const parts = text.split(URL_PATTERN);
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2 === 0) {
          const trimmed = part.replace(/\n+$/, "");
          return trimmed ? (
            <pre key={i} className={`${contentClassName} share-preview-text`}>
              {trimmed}
            </pre>
          ) : null;
        }
        let host = part;
        try {
          host = new URL(part).host.replace(/^www\./, "");
        } catch {
          // Keep the raw text if it isn't a parseable URL.
        }
        return (
          <div key={i} className="share-link-card" title={part}>
            <img src="/assets/wwz_social_image.png" alt="" className="share-link-card-image" />
            <div className="share-link-card-text">
              <div className="share-link-card-title">Words With Zaps</div>
              <div className="share-link-card-url">{host} · game link</div>
            </div>
          </div>
        );
      })}
    </>
  );
}


const NOTE_PART = /(https?:\/\/\S+|wwz-media-slot:\/\/\S+|nostr:npub1[02-9ac-hj-np-z]+|#[A-Za-z0-9_]+)/;

function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function mentionName(npub: string, names: Record<string, string>): string {
  try {
    const decoded = nip19.decode(npub);
    if (decoded.type === "npub" && names[decoded.data]) return names[decoded.data];
  } catch {
    // Fall through to the short key.
  }
  return `${npub.slice(0, 10)}…${npub.slice(-4)}`;
}

/**
 * A note shown the way a Nostr client will show it, before the player signs
 * it: their name and picture, the exact text with mentions as names, the
 * attached image where its link sits, the game link as a card when
 * `gameLink` is given, and other links shortened the way clients show them.
 */
export function NotePreview({
  text,
  authorName,
  authorPicture,
  mentionNames = {},
  image,
  uploading = false,
  imageName = "snapshot",
  onImageToggle,
  imageOffer,
  gameLink,
  meta = "now · via Words With Zaps",
}: {
  text: string;
  authorName: string;
  authorPicture?: string | null;
  /** Display names by hex pubkey, for `nostr:npub` mentions. */
  mentionNames?: Record<string, string>;
  /** Shown where MEDIA_SLOT is in the text. */
  image?: { src: string; alt: string } | null;
  /** The image is on its way up: stripes move over it. */
  uploading?: boolean;
  /** What the image is called on its buttons. */
  imageName?: string;
  /**
   * Lets the player leave the image out (an × on it) or put it back (a button
   * under the note). Pass it only while there is an image to choose about.
   */
  onImageToggle?: (include: boolean) => void;
  /** Makes the add button an invitation, with a look at the image once it's drawn. */
  imageOffer?: { title: string; src?: string };
  gameLink?: string;
  /** Subtitle line under the author name. */
  meta?: string;
}) {
  // Each button replaces the other, so keyboard focus moves to the new one,
  // even if the image takes a moment to be drawn.
  const chosen = useRef<boolean | null>(null);
  const keepFocus = (button: HTMLButtonElement | null, included: boolean) => {
    if (!button || chosen.current !== included) return;
    chosen.current = null;
    button.focus({ preventScroll: true });
  };
  const toggleImage = (include: boolean) => {
    chosen.current = include;
    onImageToggle?.(include);
  };
  const parts = text.split(NOTE_PART);
  const isBlock = (part: string | undefined) =>
    Boolean(part && (part.startsWith(MEDIA_SLOT) || (gameLink && part === gameLink)));
  return (
    <>
      <div className="note-preview">
        <div className="note-preview-header">
          <img
            className="note-preview-avatar"
            src={authorPicture || "/assets/default-avatar.png"}
            alt=""
            onError={(event) => {
              event.currentTarget.src = "/assets/default-avatar.png";
            }}
          />
          <div className="note-preview-who">
            <div className="note-preview-name">{authorName}</div>
            <div className="note-preview-meta">{meta}</div>
          </div>
        </div>
        <div className="note-preview-body">
          {parts.map((part, i) => {
            if (i % 2 === 0) {
              // Blocks bring their own spacing; drop the blank lines around them.
              let textPart = part;
              if (isBlock(parts[i - 1])) textPart = textPart.replace(/^\n+/, "");
              if (isBlock(parts[i + 1])) textPart = textPart.replace(/\n+$/, "");
              return textPart ? <span key={i}>{textPart}</span> : null;
            }
            if (part.startsWith(MEDIA_SLOT)) {
              return image ? (
                <div key={i} className={`note-preview-image${uploading ? " t-uploading" : ""}`}>
                  <img src={image.src} alt={image.alt} />
                  {onImageToggle && !uploading && (
                    <button
                      ref={(button) => keepFocus(button, true)}
                      type="button"
                      className="note-preview-remove"
                      aria-label={`Remove ${imageName}`}
                      title={`Remove ${imageName}`}
                      onClick={() => toggleImage(false)}
                    >
                      <TbX aria-hidden="true" />
                    </button>
                  )}
                </div>
              ) : null;
            }
            if (gameLink && part === gameLink) {
              return (
                <div key={i} className="share-link-card note-preview-block" title={part}>
                  <img src="/assets/wwz_social_image.png" alt="" className="share-link-card-image" />
                  <div className="share-link-card-text">
                    <div className="share-link-card-title">Words With Zaps</div>
                    <div className="share-link-card-url">{hostOf(part)} · game link</div>
                  </div>
                </div>
              );
            }
            if (part.startsWith("nostr:")) {
              return (
                <span key={i} className="note-preview-mention">
                  @{mentionName(part.slice(6), mentionNames)}
                </span>
              );
            }
            if (part.startsWith("#")) {
              return (
                <span key={i} className="note-preview-tag">
                  {part}
                </span>
              );
            }
            return (
              <span key={i} className="note-preview-link" title={part}>
                {displayUrl(part)}
              </span>
            );
          })}
        </div>
      </div>
      {onImageToggle && !image && !uploading && (
        <button
          ref={(button) => keepFocus(button, false)}
          type="button"
          className={`note-preview-add${imageOffer ? " note-preview-offer" : ""}`}
          onClick={() => toggleImage(true)}
        >
          {imageOffer && (
            <>
              <span className="note-preview-offer-image">
                {imageOffer.src && <img src={imageOffer.src} alt="" />}
              </span>
              <strong>{imageOffer.title}</strong>
            </>
          )}
          <span className="note-preview-add-label">
            <TbPhotoPlus aria-hidden="true" />
            Add {imageName}
          </span>
        </button>
      )}
    </>
  );
}
