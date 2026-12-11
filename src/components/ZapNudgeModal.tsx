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
import { presenceClass, usePresence } from "../hooks/usePresence";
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
  /** Triggered after the modal's exit animation finishes and it unmounts. */
  onExited?: () => void;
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
  onExited,
  onOpenWalletSettings,
}: ZapNudgeModalProps) {
  useBodyScrollLock(open);
  const [selectedAmount, setSelectedAmount] = useState<number | "custom" | 0>(
    () => {
      const saved = getZapNudgeDefaultAmount();
      return saved > 0 && !PRESET_AMOUNTS.includes(saved) ? "custom" : saved;
    },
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
  const customInputRef = useRef<HTMLInputElement>(null);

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
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [customAmount]);

  const selectPresetAmount = (amount: number) => {
    setSelectedAmount(amount);
    setZapNudgeDefaultAmount(amount);
  };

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
    if (!open || !saveShareSetting) return;
    if (shareMode === "none") {
      setShareToNostrDefault(false);
      return;
    }
    setShareToNostrDefault(true);
    setShareMethodDefault(shareMode);
  }, [open, shareMode, saveShareSetting]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const { mounted, state } = usePresence(open, 150);
  const wasMountedRef = useRef(false);
  const onExitedRef = useRef(onExited);
  onExitedRef.current = onExited;

  useEffect(() => {
    if (wasMountedRef.current && !mounted) {
      onExitedRef.current?.();
    }
    wasMountedRef.current = mounted;
  }, [mounted]);

  useEffect(() => {
    if (!open || isSubmitting) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, isSubmitting, onClose]);

  if (!mounted) return null;
  const motion = presenceClass(state);

  return (
    <div className={`zap-modal-overlay t-modal-backdrop ${motion}`}>
      <div
        className={`zap-modal t-modal ${motion}`}
        role="dialog"
        aria-modal="true"
        aria-label="Share & Zap"
      >
        <div className="zap-modal-header">
          <h2>Share & Zap</h2>
          <button
            className="zap-modal-close"
            onClick={onClose}
            aria-label="Close"
            disabled={isSubmitting}
          >
            &times;
          </button>
        </div>

        <div className="zap-modal-body">
          <div className="zap-summary">
            <div className="zap-summary-top">
              <div className="zap-summary-word">{word || "Your move"}</div>
              <div className="zap-summary-points">
                {points} point{points === 1 ? "" : "s"}
              </div>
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
                    onClick={() => selectPresetAmount(0)}
                    type="button"
                    disabled={isSubmitting}
                  >
                    No zap
                  </button>
                  {PRESET_AMOUNTS.map((amount) => (
                    <button
                      key={amount}
                      className={`zap-amount-btn ${selectedAmount === amount ? "active" : ""}`}
                      onClick={() => selectPresetAmount(amount)}
                      type="button"
                      disabled={isSubmitting}
                    >
                      {amount}
                    </button>
                  ))}
                  {selectedAmount === "custom" ? (
                    <input
                      ref={customInputRef}
                      className={`zap-amount-btn zap-amount-custom-input active${customAmountInvalid ? " invalid" : ""}`}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      placeholder="sats"
                      aria-label="Custom zap amount in sats"
                      value={customAmount}
                      disabled={isSubmitting}
                      onChange={(event) =>
                        setCustomAmount(
                          event.target.value.replace(/[^\d]/g, "").slice(0, 6),
                        )
                      }
                      onBlur={() => {
                        if (customAmountValue > 0) {
                          setZapNudgeDefaultAmount(customAmountValue);
                        }
                      }}
                    />
                  ) : (
                    <button
                      className="zap-amount-btn"
                      onClick={() => {
                        setSelectedAmount("custom");
                        requestAnimationFrame(() => customInputRef.current?.focus());
                      }}
                      type="button"
                      disabled={isSubmitting}
                    >
                      Custom
                    </button>
                  )}
                </div>
                {selectedAmount === "custom" && customAmountInvalid && (
                  <p className="zap-custom-error-line">Enter a zap amount.</p>
                )}
              </>
            )}
          </div>

          <div className="zap-share-stack">
            <div className="zap-share-head">
              <h3>Share</h3>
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
            </div>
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
            </div>
          )}
        </div>

        <div className="zap-modal-footer">
          {error && (
            <div className="zap-error" role="alert">
              <span>{error}</span>
              {withImage && (
                <button
                  type="button"
                  className="zap-error-action"
                  disabled={isSubmitting}
                  onClick={() => {
                    setIncludeImage(false);
                    setError(null);
                  }}
                >
                  Post without snapshot
                </button>
              )}
            </div>
          )}

          <div className="zap-actions">
            <button
              className="zap-btn primary"
              disabled={isSubmitting || waitingForImage}
              onClick={() => {
                if (isSubmitting || waitingForImage) return;
                const zapAmountToSend = customAmountInvalid ? 0 : resolvedZapAmount;
                if (!zapsDisabled && walletConnected) {
                  if (selectedAmount !== "custom" || customAmountValue > 0) {
                    setZapNudgeDefaultAmount(zapAmountToSend);
                  }
                }
                setIsSubmitting(true);
                setError(null);
                Promise.resolve(
                  onConfirm({
                    zapAmount: zapAmountToSend,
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
    </div>
  );
}

export default ZapNudgeModal;
