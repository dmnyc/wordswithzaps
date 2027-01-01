import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { PRIZE_FAMILY_BY_ID } from "../prizes/catalog";
import { getCurrentUser } from "../nostr/client";
import { MEDIA_SLOT, uploadSnapshot, withMediaLine } from "../nostr/moveCardPost";
import { publishPrizePost } from "../nostr/prizeShare";
import { fetchProfile } from "../nostr/profiles";
import { getMoveCardsEnabled } from "../settings/appSettings";
import { CanvasBlockedError, type ImageStatus } from "../utils/canvasReadback";
import {
  prizeFullName,
  prizeGoalText,
  prizesCardAlt,
  prizesShareText,
  renderPrizesCard,
  type EarnedPrize,
} from "../utils/prizeCard";
import { PUBLIC_APP_ORIGIN } from "../utils/shareUrl";
import Modal from "./Modal";
import type { TilesFrom } from "../prizes/rules";
import { NotePreview } from "./ShareControls";
import "./PrizeShareModal.css";

interface PrizeShareModalProps {
  open: boolean;
  /** One tile, or several in one post. Keep the array while it's open. */
  tiles: EarnedPrize[];
  /** Whether one game earned them all. */
  from?: TilesFrom;
  onClose: () => void;
}

/**
 * Share earned prize tiles as a note: editable text, the prize card
 * image, and a preview of exactly what will be posted. The image uploads
 * only when the player posts.
 */
export function PrizeShareModal({ open, tiles: earned, from = "game", onClose }: PrizeShareModalProps) {
  // How many games it took to beat the computer: the player can leave it out.
  const [showTries, setShowTries] = useState(true);
  const hasTries = earned.length === 1 && Boolean(earned[0].tries);
  const tiles = useMemo(
    () => (showTries ? earned : earned.map((t) => ({ ...t, tries: undefined }))),
    [earned, showTries],
  );
  const link = PUBLIC_APP_ORIGIN;
  const [text, setText] = useState(() => prizesShareText(tiles, link, from));
  const [author, setAuthor] = useState<{ name: string; picture: string | null }>({ name: "", picture: null });
  const [image, setImage] = useState<{ png: Blob; src: string; alt: string } | null>(null);
  const [imageStatus, setImageStatus] = useState<ImageStatus>("none");
  const [includeImage, setIncludeImage] = useState(getMoveCardsEnabled);
  // Drawn only once it's wanted.
  const [drawImage, setDrawImage] = useState(includeImage);
  const [posting, setPosting] = useState(false);
  const [posted, setPosted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fresh text and state each time it opens.
  useEffect(() => {
    if (!open) return;
    setShowTries(true);
    setText(prizesShareText(earned, link, from));
    setIncludeImage(getMoveCardsEnabled());
    setDrawImage(getMoveCardsEnabled());
    setPosted(false);
    setError(null);
  }, [open, earned, link, from]);

  const pubkey = getCurrentUser()?.pubkey;
  useEffect(() => {
    if (!open || !pubkey) return;
    let canceled = false;
    fetchProfile(pubkey)
      .then((p) => {
        if (!canceled) setAuthor({ name: p?.displayName || p?.name || "", picture: p?.picture || null });
      })
      .catch(() => {});
    return () => {
      canceled = true;
    };
  }, [open, pubkey]);

  useEffect(() => {
    if (!open) return;
    if (!drawImage) {
      setImage(null);
      setImageStatus("off");
      return;
    }
    let canceled = false;
    let src: string | null = null;
    const playerName = author.name || "A player";
    setImage(null);
    setImageStatus("drawing");
    renderPrizesCard(tiles, playerName, from)
      .then((png) => {
        if (canceled) return;
        src = URL.createObjectURL(png);
        setImage({ png, src, alt: prizesCardAlt(tiles, playerName, from) });
        setImageStatus("ready");
      })
      .catch((err) => {
        console.warn("Prize card not drawn:", err);
        if (!canceled) setImageStatus(err instanceof CanvasBlockedError ? "blocked" : "failed");
      });
    return () => {
      canceled = true;
      if (src) URL.revokeObjectURL(src);
    };
  }, [open, tiles, from, author.name, drawImage]);

  const imageReady = imageStatus === "ready" && Boolean(image);
  const withImage = imageReady && includeImage;
  const chooseImage = (include: boolean) => {
    setIncludeImage(include);
    if (include) setDrawImage(true);
  };
  /** Changes only its own sentence in the text, so the player's edits stay. */
  const chooseTries = (show: boolean) => {
    const plain = prizeGoalText({ ...earned[0], tries: undefined });
    const counted = prizeGoalText(earned[0]);
    setShowTries(show);
    setText((t) => (show ? t.replace(plain, () => counted) : t.replace(counted, () => plain)));
  };
  const empty = text.trim().length === 0;

  const handlePost = async () => {
    if (posting || empty) return;
    setPosting(true);
    setError(null);
    let media = null;
    if (withImage && image) {
      try {
        media = await uploadSnapshot(image.png, { description: `Words With Zaps: prize tile${tiles.length > 1 ? "s" : ""}`, alt: image.alt });
      } catch (err) {
        const reason = err instanceof Error ? err.message : "unknown error";
        setError(`${reason}. Nothing was posted.`);
        setPosting(false);
        return;
      }
    }
    try {
      await publishPrizePost(media ? withMediaLine(text, media.url, link) : text, media);
      setPosted(true);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "unknown error";
      setError(`The post didn't go out (${reason}).`);
    } finally {
      setPosting(false);
    }
  };

  const footer = posted ? (
    <button type="button" className="prize-share-post" onClick={onClose}>
      Done
    </button>
  ) : (
    <button
      type="button"
      className="prize-share-post"
      onClick={handlePost}
      disabled={posting || empty || imageStatus === "drawing"}
    >
      {posting ? "Posting…" : "Post"}
    </button>
  );

  return createPortal(
    <Modal
      open={open}
      title={
        tiles.length === 1
          ? `Share ${prizeFullName(PRIZE_FAMILY_BY_ID[tiles[0].family], tiles[0].level)}`
          : `Share ${tiles.length} prize tiles`
      }
      onClose={posting ? () => {} : onClose}
      className="prize-share-modal"
      footer={footer}
    >
      {posted ? (
        <p className="prize-share-done" role="status">
          Posted. Your followers will see it in their feeds.
        </p>
      ) : (
        <>
          <label className="prize-share-label" htmlFor="prize-share-text">
            Post text
          </label>
          <textarea
            id="prize-share-text"
            className="prize-share-input"
            rows={7}
            maxLength={600}
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={posting}
          />
          {hasTries && (
            <label className="prize-share-switch">
              Show tries
              <input
                type="checkbox"
                role="switch"
                checked={showTries}
                onChange={(e) => chooseTries(e.target.checked)}
                disabled={posting}
              />
            </label>
          )}
          <div className="prize-share-preview">
            <div className="prize-share-preview-title">Post preview</div>
            <NotePreview
              text={withImage ? withMediaLine(text, MEDIA_SLOT, link) : text}
              authorName={author.name || "You"}
              authorPicture={author.picture}
              image={withImage ? image : null}
              imageName="image"
              onImageToggle={imageReady || imageStatus === "off" ? chooseImage : undefined}
              uploading={posting}
            />
            {imageStatus === "drawing" && <p className="prize-share-note">Drawing the image…</p>}
            {imageStatus === "failed" && (
              <p className="prize-share-note">The image couldn&apos;t be drawn, so this post is text only.</p>
            )}
            {imageStatus === "blocked" && (
              <p className="prize-share-note">
                Your browser&apos;s fingerprinting protection blocks the image, so this post is text only.
              </p>
            )}
          </div>
          {error && (
            <p className="prize-share-error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </Modal>,
    document.body,
  );
}

export default PrizeShareModal;
