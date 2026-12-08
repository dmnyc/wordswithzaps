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
 * - mentions: typing `@` suggests people, those in the thread first, then a
 *   Brainstorm search (web-of-trust ranked); a picked `@Name` is published
 *   as a NIP-27 `nostr:npub…` mention and p-tagged by the caller's tags. The
 *   name is inserted with the browser's own insertText, so undo still works.
 *
 * Off here, as a game reply doesn't need them: media, mention pills, quotes,
 * polls, long-form, proof of work, relay drafts, and the account picker.
 * Reply threading tags are built by the caller's `onPost`.
 */
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { nip19 } from "nostr-tools";
import type { NostrProfile } from "../types/nostr";
import { searchProfilesRanked } from "../nostr/profiles";
import { ensureFollowProfiles, searchFollowProfiles } from "../nostr/followProfiles";
import { getModeration, subscribeToModeration } from "../stores/moderationStore";
import {
  activeMentionQuery,
  encodeMentions,
  insertMention,
  type PickedMention,
} from "../utils/mentions";
import UserAvatar from "./UserAvatar";
import "./ThreadComposer.css";

const MENTIONS_SUFFIX = "_mentions";
const MAX_SUGGESTIONS = 8;
// Height the suggestion list needs above the box before it flips below.
const MENTIONS_ROOM = 220;

function readMentions(key: string): PickedMention[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter(
          (m): m is PickedMention =>
            !!m && typeof m.name === "string" && /^[0-9a-f]{64}$/.test(m.pubkey),
        )
      : [];
  } catch {
    return [];
  }
}

function shortNpub(pubkey: string): string {
  try {
    const npub = nip19.npubEncode(pubkey);
    return `${npub.slice(0, 10)}…${npub.slice(-4)}`;
  } catch {
    return pubkey.slice(0, 8);
  }
}

/** The name a mention shows as while typing: one line, a sane length. */
function mentionName(p: NostrProfile): string {
  const name = (p.displayName || p.name || "").replace(/\s+/g, " ").trim().slice(0, 40);
  return name || shortNpub(p.pubkey);
}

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
  /** People to suggest first for an @mention: those in the thread. */
  mentionCandidates?: NostrProfile[];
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
  mentionCandidates,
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
  // People picked from the suggestions, kept with the draft.
  const [mentions, setMentions] = useState<PickedMention[]>(() =>
    readMentions(DRAFT_PREFIX + draftKey + MENTIONS_SUFFIX),
  );
  const mentionsRef = useRef(mentions);
  mentionsRef.current = mentions;
  const [mentionQuery, setMentionQuery] = useState<{ start: number; query: string } | null>(null);
  const [suggestions, setSuggestions] = useState<NostrProfile[]>([]);
  const [searching, setSearching] = useState(false);
  // Brainstorm results that are plain name matches, not ranked by trust.
  const [unranked, setUnranked] = useState<Set<string>>(() => new Set());
  const follows = useSyncExternalStore(subscribeToModeration, () => getModeration().follows);
  const [activeIndex, setActiveIndex] = useState(0);
  // Escape hides the list until the @word being typed changes.
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const searchSeq = useRef(0);
  // Read through a ref: callers may pass a fresh array every render, which
  // must not restart the search.
  const candidatesRef = useRef(mentionCandidates);
  candidatesRef.current = mentionCandidates;

  // A different thread: bring back its own draft.
  useEffect(() => {
    setText(readStorage(DRAFT_PREFIX + draftKey));
    setMentions(readMentions(DRAFT_PREFIX + draftKey + MENTIONS_SUFFIX));
    setMentionQuery(null);
    setPhase({ kind: "idle" });
  }, [draftKey]);

  useEffect(() => {
    writeStorage(DRAFT_PREFIX + draftKey, text);
  }, [draftKey, text]);

  useEffect(() => {
    writeStorage(
      DRAFT_PREFIX + draftKey + MENTIONS_SUFFIX,
      mentions.length ? JSON.stringify(mentions) : "",
    );
  }, [draftKey, mentions]);

  // Suggestions, in order: people in this thread, then people you follow
  // (both matched on this device, at once), then from two letters on a
  // Brainstorm search for everyone else, appended when it answers.
  const query = mentionQuery?.query ?? null;
  useEffect(() => {
    if (query === null) {
      setSuggestions([]);
      setSearching(false);
      setUnranked(new Set());
      return;
    }
    const seq = ++searchSeq.current;
    const q = query.toLowerCase();
    const fromThread = (candidatesRef.current ?? []).filter((p) => {
      const names = [p.displayName, p.name].filter(Boolean).map((n) => n!.toLowerCase());
      return !q || names.some((n) => n.includes(q));
    });
    let found: NostrProfile[] = [];
    const show = () => {
      const merged: NostrProfile[] = [];
      const seen = new Set<string>();
      for (const p of [...fromThread, ...searchFollowProfiles(q, MAX_SUGGESTIONS), ...found]) {
        if (seen.has(p.pubkey)) continue;
        seen.add(p.pubkey);
        merged.push(p);
      }
      setSuggestions(merged.slice(0, MAX_SUGGESTIONS));
    };
    show();
    setActiveIndex(0);
    setUnranked(new Set());
    ensureFollowProfiles()
      .then(() => {
        if (seq === searchSeq.current) show();
      })
      .catch(() => {});
    if (query.length < 2) {
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchProfilesRanked(query, MAX_SUGGESTIONS)
        .then((result) => {
          if (seq !== searchSeq.current) return;
          found = result.profiles;
          setUnranked(
            result.ranked ? new Set() : new Set(result.profiles.map((p) => p.pubkey)),
          );
          show();
        })
        .catch(() => {})
        .finally(() => {
          if (seq === searchSeq.current) setSearching(false);
        });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const updateMentionQuery = (value: string, caret: number | null) => {
    const next = caret === null ? null : activeMentionQuery(value, caret);
    setMentionQuery(next);
    if (next?.start !== dismissedAt) setDismissedAt(null);
  };

  const pickMention = (profile: NostrProfile) => {
    const el = textareaRef.current;
    if (!el || !mentionQuery) return;
    const name = mentionName(profile);
    const caret = el.selectionStart ?? textRef.current.length;
    setMentions((prev) => [
      ...prev.filter((m) => m.name !== name),
      { name, pubkey: profile.pubkey },
    ]);
    setMentionQuery(null);
    el.focus();
    // The browser's own insert keeps the change on the undo stack.
    el.setSelectionRange(mentionQuery.start, caret);
    const next = insertMention(textRef.current, mentionQuery.start, caret, name);
    const inserted = `@${name} `;
    const viaBrowser =
      typeof document.execCommand === "function" &&
      document.execCommand("insertText", false, inserted);
    if (!viaBrowser) {
      setText(next.text);
      requestAnimationFrame(() => el.setSelectionRange(next.caret, next.caret));
    }
  };

  const showMentions =
    mentionQuery !== null &&
    dismissedAt !== mentionQuery.start &&
    (suggestions.length > 0 || searching || mentionQuery.query.length >= 2);

  // The list opens upward, unless the scrolling panel around the box would
  // cut it off; then it opens under the text box instead.
  const [mentionsBelowAt, setMentionsBelowAt] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!showMentions) return;
    const ta = textareaRef.current;
    const box = ta?.parentElement;
    if (!ta || !box) return;
    let clipTop = 0;
    for (let el = box.parentElement; el; el = el.parentElement) {
      const overflow = getComputedStyle(el).overflowY;
      if (overflow === "auto" || overflow === "scroll" || overflow === "hidden") {
        clipTop = el.getBoundingClientRect().top;
        break;
      }
    }
    const roomAbove = box.getBoundingClientRect().top - Math.max(clipTop, 0);
    setMentionsBelowAt(roomAbove < MENTIONS_ROOM ? ta.offsetTop + ta.offsetHeight + 6 : null);
  }, [showMentions]);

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
    const body = encodeMentions(replyTextToPublish(textRef.current), mentionsRef.current);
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
      setMentions([]);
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
    const body = encodeMentions(replyTextToPublish(text), mentions);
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
          updateMentionQuery(e.target.value, e.target.selectionStart);
          if (phase.kind !== "idle") setPhase({ kind: "idle" });
        }}
        onSelect={(e) =>
          updateMentionQuery(e.currentTarget.value, e.currentTarget.selectionStart)
        }
        onBlur={() => window.setTimeout(() => setMentionQuery(null), 150)}
        onKeyDown={(e) => {
          if (showMentions && suggestions.length > 0) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActiveIndex((i) => (i + step + suggestions.length) % suggestions.length);
              return;
            }
            if ((e.key === "Enter" && !e.metaKey && !e.ctrlKey) || e.key === "Tab") {
              e.preventDefault();
              pickMention(suggestions[activeIndex] ?? suggestions[0]);
              return;
            }
          }
          if (showMentions && e.key === "Escape") {
            // Close the list, not the dialog or bell around the composer.
            e.preventDefault();
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            setDismissedAt(mentionQuery?.start ?? null);
            return;
          }
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            startSend();
          }
        }}
        aria-label={placeholder}
        aria-autocomplete="list"
        aria-expanded={showMentions}
        aria-controls={showMentions ? `${draftKey}-mentions` : undefined}
      />
      {showMentions && (
        <ul
          className="tc-mentions"
          id={`${draftKey}-mentions`}
          role="listbox"
          aria-label="Mention someone"
          style={mentionsBelowAt === null ? undefined : { top: mentionsBelowAt, bottom: "auto" }}
        >
          {suggestions.map((p, i) => (
            <Fragment key={p.pubkey}>
              {unranked.has(p.pubkey) &&
                !unranked.has(suggestions[i - 1]?.pubkey ?? "") && (
                <li className="tc-mention-divider" role="presentation">
                  Name matches · not ranked by trust
                </li>
              )}
              <li role="option" aria-selected={i === activeIndex}>
                <button
                  type="button"
                  className={`tc-mention${i === activeIndex ? " active" : ""}`}
                  // Keep focus in the box so the caret stays where the name goes.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActiveIndex(i)}
                  onClick={() => pickMention(p)}
                >
                  <UserAvatar src={p.picture} className="tc-mention-avatar" />
                  <span className="tc-mention-text">
                    <span className="tc-mention-name">
                      {mentionName(p)}
                      {follows?.has(p.pubkey) && (
                        <span className="tc-mention-following">Following</span>
                      )}
                    </span>
                    <span className="tc-mention-sub">{p.nip05 || shortNpub(p.pubkey)}</span>
                  </span>
                </button>
              </li>
            </Fragment>
          ))}
          {searching && <li className="tc-mention-note">Searching Brainstorm…</li>}
          {!searching && suggestions.length === 0 && (
            <li className="tc-mention-note">No one found</li>
          )}
        </ul>
      )}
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
