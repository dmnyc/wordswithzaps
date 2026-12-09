import { useEffect, useMemo, useRef, useState } from "react";
import {
  setShareToNostrDefault,
  setShareMethodDefault,
  getSaveShareSettingDefault,
  setSaveShareSettingDefault,
  getZapNudgeDefaultAmount,
  setZapNudgeDefaultAmount,
} from "../settings/appSettings";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import type { GameThreadState, ShareMode } from "../nostr/share";
import { MEDIA_SLOT, withMediaLine } from "../nostr/moveCardPost";
import { NotePreview, ShareToggle, savedTurnShareMode } from "./ShareControls";
import "./ZapNudgeModal.css";

interface ZapNudgeModalProps {
  open: boolean;
  word: string;
  points: number;
  myScore: number;
  opponentScore: number;
  opponentLabel: string;
  walletConnected: boolean;
  zapsDisabled: boolean;
  /** Exact text of the game thread post, as it will be signed. */
  shareText: string;
  gameLink: string;
  authorName: string;
  authorPicture?: string | null;
  /** Display names by hex pubkey, for mentions in the post. */
  mentionNames?: Record<string, string>;
  /** The move image, drawn on this device and not uploaded until confirm. */
  moveImage?: { src: string; alt: string } | null;
  moveImageStatus: "none" | "drawing" | "ready" | "failed";
  gameThread?: GameThreadState | null;
  loadingThread?: boolean;
  /** Rejects with a message to show (e.g. the image upload failed). */
  onConfirm: (options: {
    zapAmount: number;
    shareMode: ShareMode;
    includeImage: boolean;
    replyTo?: string;
  }) => void | Promise<void>;
  onClose: () => void;
  onOpenWalletSettings?: () => void;
}

const PRESET_AMOUNTS = [21, 50, 100, 500];
export function ZapNudgeModal({
  open,
  word,
  points,
  myScore,
  opponentScore,
  opponentLabel,
  walletConnected,
  zapsDisabled,
  shareText,
  gameLink,
  authorName,
  authorPicture,
  mentionNames,
  moveImage,
  moveImageStatus,
  gameThread,
  loadingThread,
  onConfirm,
  onClose,
  onOpenWalletSettings,
}: ZapNudgeModalProps) {
  useBodyScrollLock(open);
  const [selectedAmount, setSelectedAmount] = useState<number | "custom" | 0>(
    getZapNudgeDefaultAmount(),
  );
  const [customAmount, setCustomAmount] = useState(() => {
    const saved = getZapNudgeDefaultAmount();
    return saved > 0 && !PRESET_AMOUNTS.includes(saved) ? String(saved) : "";
  });
  const [shareMode, setShareMode] = useState<ShareMode>(savedTurnShareMode);
  const [saveShareSetting, setSaveShareSetting] = useState(() =>
    getSaveShareSettingDefault(),
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [includeImage, setIncludeImage] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    if (open) {
      setIsSubmitting(false);
      setIncludeImage(true);
      setError(null);
      const saved = getZapNudgeDefaultAmount();
      setSelectedAmount(
        saved > 0 && !PRESET_AMOUNTS.includes(saved) ? "custom" : saved,
      );
      setCustomAmount(
        saved > 0 && !PRESET_AMOUNTS.includes(saved) ? String(saved) : "",
      );
      setSaveShareSetting(getSaveShareSettingDefault());
      setShareMode(savedTurnShareMode());
    }
  }, [open]);

  const customAmountValue = useMemo(() => {
    const parsed = parseInt(customAmount, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }, [customAmount]);

  const resolvedZapAmount = useMemo(() => {
    if (zapsDisabled || !walletConnected) return 0;
    if (selectedAmount === "custom") return customAmountValue;
    return selectedAmount;
  }, [customAmountValue, selectedAmount, walletConnected, zapsDisabled]);

  const customAmountInvalid =
    selectedAmount === "custom" && customAmountValue <= 0;
  const hasZap = resolvedZapAmount > 0;
  const hasShare = shareMode !== "none";
  const imageReady = moveImageStatus === "ready" && Boolean(moveImage);
  const withImage = hasShare && imageReady && includeImage;
  const waitingForImage = hasShare && moveImageStatus === "drawing";
  const previewText = withImage ? withMediaLine(shareText, MEDIA_SLOT, gameLink) : shareText;
  const confirmLabel = useMemo(() => {
    if (hasZap && hasShare) return "Share & Zap";
    if (hasZap && !hasShare) return "Zap";
    if (!hasZap && hasShare) return "Share";
    return "Done";
  }, [hasShare, hasZap]);

  useEffect(() => {
    if (!saveShareSetting) return;
    if (shareMode === "none") {
      setShareToNostrDefault(false);
      return;
    }
    setShareToNostrDefault(true);
    setShareMethodDefault(shareMode);
  }, [shareMode, saveShareSetting]);

  useEffect(() => {
    const amount =
      selectedAmount === "custom" ? customAmountValue : selectedAmount;
    if (amount >= 0) {
      setZapNudgeDefaultAmount(amount);
    }
  }, [customAmountValue, selectedAmount]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  if (!open) return null;

  return (
    <div className="zap-modal-overlay">
      <div className="zap-modal">
        <button
          className="zap-modal-close"
          onClick={onClose}
          aria-label="Close"
          disabled={isSubmitting}
        >
          &times;
        </button>
        <h2>Share & Zap</h2>
        <div className="zap-summary">
          <div className="zap-summary-word">{word || "Your move"}</div>
          <div className="zap-summary-points">
            {points} point{points === 1 ? "" : "s"}
          </div>
          <div className="zap-summary-scores">
            <div>
              <span className="zap-summary-label">You</span>
              <span className="zap-summary-value">{myScore}</span>
            </div>
            <div>
              <span className="zap-summary-label">{opponentLabel}</span>
              <span className="zap-summary-value">{opponentScore}</span>
            </div>
          </div>
        </div>

        <div className="zap-section">
          <h3>Nudge opponent with a zap?</h3>
          {zapsDisabled ? (
            <p className="zap-hint">Gameplay zaps are disabled.</p>
          ) : !walletConnected ? (
            <div className="zap-wallet-cta">
              <p className="zap-hint">Connect a wallet to send a zap.</p>
              {onOpenWalletSettings && (
                <button
                  className="zap-btn tertiary"
                  type="button"
                  onClick={onOpenWalletSettings}
                  disabled={isSubmitting}
                >
                  Open Wallet Settings
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="zap-amounts">
                <button
                  className={`zap-amount-btn ${selectedAmount === 0 ? "active" : ""}`}
                  onClick={() => setSelectedAmount(0)}
                  type="button"
                  disabled={isSubmitting}
                >
                  No zap
                </button>
                {PRESET_AMOUNTS.map((amount) => (
                  <button
                    key={amount}
                    className={`zap-amount-btn ${selectedAmount === amount ? "active" : ""}`}
                    onClick={() => setSelectedAmount(amount)}
                    type="button"
                    disabled={isSubmitting}
                  >
                    {amount}
                  </button>
                ))}
                <button
                  className={`zap-amount-btn ${selectedAmount === "custom" ? "active" : ""}`}
                  onClick={() => setSelectedAmount("custom")}
                  type="button"
                  disabled={isSubmitting}
                >
                  Custom
                </button>
              </div>
              {selectedAmount === "custom" && (
                <div className="zap-custom-row">
                  {customAmountInvalid && (
                    <span className="zap-custom-error">
                      Enter a zap amount.
                    </span>
                  )}
                  <input
                    className="zap-custom-input"
                    type="number"
                    min={1}
                    placeholder="Custom sats"
                    value={customAmount}
                    disabled={isSubmitting}
                    onChange={(event) =>
                      setCustomAmount(event.target.value.slice(0, 6))
                    }
                  />
                </div>
              )}
            </>
          )}
        </div>

        <div className="zap-share-stack">
          <h3>Share</h3>
          <ShareToggle value={shareMode} onChange={setShareMode} disabled={isSubmitting} />
        </div>
        {shareMode !== "none" && (
          <div className="zap-preview">
            <div className="zap-preview-title">
              {gameThread ? "Game thread reply preview" : "Game thread post preview"}
            </div>
            <div className="zap-thread-status">
              {gameThread
                ? `Replying in this game's thread (${gameThread.postCount} ${gameThread.postCount === 1 ? "post" : "posts"} so far)`
                : loadingThread
                  ? "Checking for existing game thread..."
                  : "Starts a new game thread — future turns will reply here"}
            </div>
            <NotePreview
              text={previewText}
              authorName={authorName}
              authorPicture={authorPicture}
              mentionNames={mentionNames}
              image={withImage ? moveImage : null}
              gameLink={gameLink}
            />
            {moveImageStatus === "drawing" && (
              <p className="zap-image-note">Taking the snapshot…</p>
            )}
            {moveImageStatus === "failed" && (
              <p className="zap-image-note">
                The snapshot couldn&apos;t be drawn, so this post is text only.
              </p>
            )}
            {imageReady && (
              <label className="zap-image-toggle">
                <input
                  type="checkbox"
                  checked={includeImage}
                  disabled={isSubmitting}
                  onChange={() => {
                    setIncludeImage((prev) => !prev);
                    setError(null);
                  }}
                />
                <span>Include snapshot</span>
                {includeImage && (
                  <span className="zap-image-hint">Uploads to Blossom when you post.</span>
                )}
              </label>
            )}
          </div>
        )}

        {error && (
          <p className="zap-error" role="alert">
            {error}
          </p>
        )}

        <div className="zap-actions">
          <label className="zap-save-setting">
            <input
              type="checkbox"
              checked={saveShareSetting}
              disabled={isSubmitting}
              onChange={() => {
                setSaveShareSetting((prev) => {
                  const next = !prev;
                  setSaveShareSettingDefault(next);
                  if (next) {
                    if (shareMode === "none") {
                      setShareToNostrDefault(false);
                    } else {
                      setShareToNostrDefault(true);
                      setShareMethodDefault(shareMode);
                    }
                  }
                  return next;
                });
              }}
            />
            <span>Save share setting</span>
          </label>
          <button
            className="zap-btn primary"
            disabled={isSubmitting || waitingForImage}
            onClick={() => {
              if (isSubmitting || waitingForImage) return;
              setIsSubmitting(true);
              setError(null);
              Promise.resolve(
                onConfirm({
                  zapAmount: customAmountInvalid ? 0 : resolvedZapAmount,
                  shareMode,
                  includeImage: withImage,
                }),
              )
                .catch((err) => {
                  if (isMountedRef.current) {
                    setError(err instanceof Error ? err.message : String(err));
                  }
                })
                .finally(() => {
                  if (isMountedRef.current) {
                    setIsSubmitting(false);
                  }
                });
            }}
          >
            {isSubmitting ? (withImage ? "Uploading snapshot…" : "Sending…") : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ZapNudgeModal;
