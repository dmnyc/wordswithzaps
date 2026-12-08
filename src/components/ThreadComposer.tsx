/**
 * The reply composer for game threads, used in the game's thread window and
 * in the notifications panel. Modeled on the shared composer spec in
 * editor-matrix (docs/composer-component.md), with the options a short public
 * reply needs:
 *
 * - Editing: a native <textarea>, so typing, Enter (a new line, never send),
 *   undo, plain-text paste and drop behave as the editor-matrix cases expect.
 *   The app never rewrites the text under the caret, which keeps undo intact.
 * - counter: a length meter once the reply nears the limit.
 * - drafts: autosaved per thread, restored on reopen, cleared once sent.
 * - duplicateGuard: the same reply twice in a row is held until pressed again.
 * - sendDelay: a short review countdown before the irreversible publish, with
 *   Cancel and Send now.
 * - relayReport: which relays took the reply, or that none did and why.
 *
 * Off here, as a game reply doesn't need them: media, mention pills, quotes,
 * polls, long-form, proof of work, relay drafts, and the account picker.
 * Reply threading tags are built by the caller's `onPost`.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import "./ThreadComposer.css";

const DRAFT_PREFIX = "wwz_reply_draft_";
const LAST_SENT_PREFIX = "wwz_reply_last_";

export interface ThreadComposerProps {
  /** Identifies the thread or post being answered, for drafts and the duplicate guard. */
  draftKey: string;
  placeholder?: string;
  maxLength?: number;
  /** Seconds to review before sending; 0 sends at once. */
  sendDelaySeconds?: number;
  autoFocus?: boolean;
  disabled?: boolean;
  /** A short line over the editor, such as who is being answered. */
  context?: React.ReactNode;
  onCancelContext?: () => void;
  /** Publish the reply; resolves with the relays that accepted it. */
  onPost: (text: string) => Promise<{ relays: string[] }>;
  onPosted?: (text: string) => void;
}

type Phase =
  | { kind: "idle" }
  | { kind: "holdDuplicate" }
  | { kind: "countdown"; left: number }
  | { kind: "sending" }
  | { kind: "sent"; relays: string[] }
  | { kind: "failed"; message: string };

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeStorage(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // storage full or unavailable: the draft just isn't kept
  }
}

function relayName(url: string): string {
  return url.replace(/^wss:\/\//i, "").replace(/\/$/, "");
}

/** What gets published: the text as written, minus surrounding blank space. */
function replyTextToPublish(text: string): string {
  return text.replace(/^\s*\n/, "").trimEnd();
}

export default function ThreadComposer({
  draftKey,
  placeholder = "Reply…",
  maxLength = 1000,
  sendDelaySeconds = 3,
  autoFocus = false,
  disabled = false,
  context,
  onCancelContext,
  onPost,
  onPosted,
}: ThreadComposerProps) {
  const [text, setText] = useState(() => readStorage(DRAFT_PREFIX + draftKey));
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const sendingRef = useRef(false);
  const textRef = useRef(text);
  textRef.current = text;

  // A different thread: bring back its own draft.
  useEffect(() => {
    setText(readStorage(DRAFT_PREFIX + draftKey));
    setPhase({ kind: "idle" });
  }, [draftKey]);

  useEffect(() => {
    writeStorage(DRAFT_PREFIX + draftKey, text);
  }, [draftKey, text]);

  useEffect(() => {
    if (autoFocus) textareaRef.current?.focus();
  }, [autoFocus, draftKey]);

  // Grow with the text, up to the CSS max-height.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };
  useEffect(() => clearTimer, []);

  const publish = useCallback(async () => {
    clearTimer();
    if (sendingRef.current) return; // Send now and the timer can't both send
    const body = replyTextToPublish(textRef.current);
    if (!body) {
      setPhase({ kind: "idle" });
      return;
    }
    sendingRef.current = true;
    setPhase({ kind: "sending" });
    try {
      const { relays } = await onPost(body);
      if (relays.length === 0) {
        setPhase({
          kind: "failed",
          message: "No relay accepted your reply. It's still here; try again.",
        });
        return;
      }
      writeStorage(LAST_SENT_PREFIX + draftKey, body);
      setText("");
      setPhase({ kind: "sent", relays });
      onPosted?.(body);
    } catch (err) {
      setPhase({
        kind: "failed",
        message: `Couldn't post: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      sendingRef.current = false;
    }
  }, [draftKey, onPost, onPosted]);

  const startSend = () => {
    const body = replyTextToPublish(text);
    if (!body || disabled) return;
    if (phase.kind === "countdown" || phase.kind === "sending") return;
    const isDuplicate = body === readStorage(LAST_SENT_PREFIX + draftKey);
    if (isDuplicate && phase.kind !== "holdDuplicate") {
      setPhase({ kind: "holdDuplicate" });
      return;
    }
    if (sendDelaySeconds <= 0) {
      void publish();
      return;
    }
    // The count lives in a local, not a state updater: StrictMode runs
    // updaters twice, which would publish twice.
    let left = sendDelaySeconds;
    setPhase({ kind: "countdown", left });
    timerRef.current = window.setInterval(() => {
      left -= 1;
      if (left <= 0) {
        void publish();
      } else {
        setPhase({ kind: "countdown", left });
      }
    }, 1000);
  };

  const cancelCountdown = () => {
    clearTimer();
    setPhase({ kind: "idle" });
    textareaRef.current?.focus();
  };

  const length = text.length;
  const nearLimit = length >= maxLength * 0.8;
  const busy = phase.kind === "countdown" || phase.kind === "sending";
  const canSend = Boolean(replyTextToPublish(text)) && !disabled && !busy;

  return (
    <div className={`thread-composer-box${busy ? " busy" : ""}`}>
      {context && (
        <div className="tc-context">
          <span className="tc-context-text">{context}</span>
          {onCancelContext && (
            <button
              type="button"
              className="tc-context-cancel"
              onClick={onCancelContext}
              aria-label="Stop replying to this post"
            >
              ×
            </button>
          )}
        </div>
      )}
      <textarea
        ref={textareaRef}
        className="tc-input"
        value={text}
        maxLength={maxLength}
        rows={2}
        placeholder={placeholder}
        disabled={disabled || busy}
        onChange={(e) => {
          setText(e.target.value);
          if (phase.kind !== "idle") setPhase({ kind: "idle" });
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            startSend();
          }
        }}
        aria-label={placeholder}
      />
      <div className="tc-row">
        <div className="tc-status" role="status" aria-live="polite">
          {phase.kind === "countdown" && (
            <span>
              Posting in {phase.left}…{" "}
              <button type="button" className="tc-link" onClick={() => void publish()}>
                Send now
              </button>
            </span>
          )}
          {phase.kind === "sending" && <span>Posting…</span>}
          {phase.kind === "holdDuplicate" && (
            <span className="tc-warn">
              You just posted this. Press Post again to send it anyway.
            </span>
          )}
          {phase.kind === "sent" && (
            <span className="tc-ok" title={phase.relays.map(relayName).join("\n")}>
              ✓ Posted to {phase.relays.length} relay{phase.relays.length === 1 ? "" : "s"}
            </span>
          )}
          {phase.kind === "failed" && <span className="tc-error">{phase.message}</span>}
          {phase.kind === "idle" && (
            <span className="tc-hint">Public on Nostr · ⌘/Ctrl+Enter to post</span>
          )}
        </div>
        {nearLimit && (
          <span className={`tc-counter${length >= maxLength ? " full" : ""}`}>
            {length}/{maxLength}
          </span>
        )}
        {phase.kind === "countdown" ? (
          <button type="button" className="tc-btn secondary" onClick={cancelCountdown}>
            Cancel
          </button>
        ) : (
          <button
            type="button"
            className="tc-btn primary"
            onClick={startSend}
            disabled={!canSend}
          >
            {phase.kind === "sending" ? "Posting…" : "Post"}
          </button>
        )}
      </div>
    </div>
  );
}
