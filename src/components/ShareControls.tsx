import { getShareToNostrDefault } from "../settings/appSettings";
import type { ShareMode } from "../nostr/share";
import "./ShareControls.css";

/**
 * Turn-time sharing is either a post in the game's thread (the first share
 * starts the thread, later ones reply to it) or nothing at all.
 */
export const TURN_SHARE_OPTIONS: { value: ShareMode; label: string }[] = [
  { value: "public-thread", label: "Post to game thread" },
  { value: "none", label: "Don't share" },
];

/** Saved defaults from older versions may name modes that are no longer offered. */
export function savedTurnShareMode(): ShareMode {
  return getShareToNostrDefault() ? "public-thread" : "none";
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
