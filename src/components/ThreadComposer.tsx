/**
 * The reply composer for game threads, used in the game's thread window and
 * in the notifications panel. Modeled on the shared composer spec in
 * editor-matrix (docs/composer-component.md), with the options a short public
 * reply needs:
 *
 * - Editing: the spec's editor layer (src/composer/mentionEditor.ts, ported
 *   from Sidecar): a contenteditable with atomic mention pills, plain-text
 *   paste and drop, copy that writes plain text, and the caret rules around
 *   pills. Enter is a new line, never send.
 * - counter: a length meter once the reply nears the limit.
 * - drafts: autosaved per thread, restored on reopen, cleared once sent.
 * - duplicateGuard: the same reply twice in a row is held until pressed again.
 * - sendDelay: a short review countdown before the irreversible publish, with
 *   Cancel, or tap the filling Post button to send now.
 * - relayReport: which relays took the reply, or that none did and why.
 *
 * - mentions: typing `@` suggests people (the thread's, then your follows,
 *   then Brainstorm); a pick becomes a pill holding its `nostr:npub…`
 *   address, which is what the text saves and publishes (NIP-27), p-tagged
 *   by the caller's tags.
 *
 * - media: pictures from the photo button, a paste or a drop, each with alt
 *   text. They're cleaned and shrunk when added, and upload at Post
 *   unless you upload one early from the list for its link.
 *
 * - quotes: a pasted post address becomes a card, above or below the
 *   images. Only the note composer turns this on.
 *
 * Off here, as a game reply doesn't need them: videos,
 * polls, long-form, proof of work, relay drafts, and the account picker.
 * Reply threading tags are built by the caller's `onPost`.
 *
 * The note composer (NoteComposer.tsx) uses this too, with a preview,
 * extra tools, a character count, and drafts of its own (noteDrafts.ts).
 */
import {
  type CSSProperties,
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { NostrProfile } from "../types/nostr";
import { shortNpub } from "../utils/shortNpub";
import { fetchProfile, getCachedProfile, searchProfilesRanked } from "../nostr/profiles";
import { ensureFollowProfiles, searchFollowProfiles } from "../nostr/followProfiles";
import { getModeration, subscribeToModeration } from "../stores/moderationStore";
import { encodeMentions, type PickedMention } from "../utils/mentions";
import { createMentionEditor, type MentionEditor } from "../composer/mentionEditor";
import UserAvatar from "./UserAvatar";
import { TbPhoto, TbPlus, TbX } from "react-icons/tb";
import { EmojiButton, EmojiPanel } from "./EmojiPicker";
import { GifButton, GifPanel } from "./GifPicker";
import ComposerImages from "./ComposerImages";
import QuotedPost from "./QuotedPost";
import { attachableLinks, loadLink, withoutLink } from "../composer/imageLinks";
import { mediaKind } from "../utils/noteContent";
import { IMAGE_TYPES, prepareImage } from "../composer/imagePrep";
import {
  quoteFromPaste,
  takeTrailingQuote,
  withAttachments,
  type AttachedQuote,
} from "../composer/quote";
import {
  getStagedImages,
  MAX_IMAGES,
  removeStagedImages,
  stageImage,
  stageLinkedImage,
  subscribeStagedImages,
  type StagedImage,
} from "../composer/stagedImages";
import { ownBlossomServers, uploadStagedImages } from "../nostr/postImages";
import type { MediaAttachment } from "../nostr/moveCardPost";
import "./ThreadComposer.css";

const LEGACY_MENTIONS_SUFFIX = "_mentions";
const MAX_SUGGESTIONS = 8;
// Height the suggestion list needs above the box before it flips below.
const MENTIONS_ROOM = 220;

/**
 * Drafts saved before mentions were pills kept `@Name` in the text and the
 * people picked beside it; read once, written as `nostr:` mentions.
 */
function readDraft(draftKey: string): string {
  const text = readStorage(DRAFT_PREFIX + draftKey);
  const legacyKey = DRAFT_PREFIX + draftKey + LEGACY_MENTIONS_SUFFIX;
  const legacy = readStorage(legacyKey);
  if (!legacy) return text;
  writeStorage(legacyKey, "");
  try {
    const parsed: unknown = JSON.parse(legacy);
    const picked = Array.isArray(parsed)
      ? parsed.filter(
          (m): m is PickedMention =>
            !!m && typeof m.name === "string" && /^[0-9a-f]{64}$/.test(m.pubkey),
        )
      : [];
    return encodeMentions(text, picked);
  } catch {
    return text;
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
  /**
   * Publish the reply; resolves with the relays that accepted it. The text
   * already ends with the links of the images in `media`, and the quoted post.
   */
  onPost: (text: string, media: MediaAttachment[]) => Promise<{ relays: string[] }>;
  onPosted?: (text: string) => void;
  /** False keeps nothing once the composer closes. */
  saveDraft?: boolean;
  /** What is being written, for messages: "reply", "note". */
  noun?: string;
  /** Show the character count while writing. */
  showCount?: boolean;
  /** Adds Write and Preview tabs; the preview also shows during the countdown. */
  renderPreview?: (
    text: string,
    images: StagedImage[],
    quote: AttachedQuote | null,
  ) => React.ReactNode;
  /** Pasting a post's address attaches the post instead of pasting text. */
  quotes?: boolean;
  /** Offers GIFs, starting with ones for these words (the game's latest). */
  gifWords?: string[];
  /** Extra buttons after the emoji button, and what they open under the row. */
  tools?: React.ReactNode;
  toolPanel?: React.ReactNode;
  /** At the end of the Write and Preview row. */
  tabsEnd?: React.ReactNode;
  /** What to open with, when the caller keeps the draft itself (saveDraft false). */
  initial?: { text: string; quote: AttachedQuote | null };
  /** Every change to what's written, for a caller that keeps the draft. */
  onDraft?: (draft: { text: string; quote: AttachedQuote | null; images: StagedImage[] }) => void;
  /** Whether it's on its way out, or a picture is still being added. */
  onBusy?: (busy: boolean) => void;
}

type Phase =
  | { kind: "idle" }
  | { kind: "holdDuplicate" }
  | { kind: "countdown"; left: number }
  | { kind: "sending"; uploading?: boolean }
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

const imageFiles = (data: DataTransfer): File[] =>
  Array.from(data.files).filter((f) => f.type.startsWith("image/"));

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
  saveDraft = true,
  noun = "reply",
  showCount = false,
  renderPreview,
  quotes = false,
  gifWords,
  tools,
  toolPanel,
  tabsEnd,
  initial,
  onDraft,
  onBusy,
}: ThreadComposerProps) {
  const [text, setText] = useState(() => (saveDraft ? readDraft(draftKey) : (initial?.text ?? "")));
  const [previewing, setPreviewing] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const editorElRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<MentionEditor | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [gifsOpen, setGifsOpen] = useState(false);
  const timerRef = useRef<number | null>(null);
  const sendingRef = useRef(false);
  const textRef = useRef(text);
  textRef.current = text;
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<NostrProfile[]>([]);
  const [searching, setSearching] = useState(false);
  // Brainstorm results that are plain name matches, not ranked by trust.
  const [unranked, setUnranked] = useState<Set<string>>(() => new Set());
  const follows = useSyncExternalStore(subscribeToModeration, () => getModeration().follows);
  const [activeIndex, setActiveIndex] = useState(0);
  const searchSeq = useRef(0);
  // Read through a ref: callers may pass a fresh array every render, which
  // must not restart the search.
  const candidatesRef = useRef(mentionCandidates);
  candidatesRef.current = mentionCandidates;
  const menuOpenRef = useRef(false);
  const images = useSyncExternalStore(subscribeStagedImages, () => getStagedImages(draftKey));
  const [quote, setQuote] = useState<AttachedQuote | null>(initial?.quote ?? null);
  const [adding, setAdding] = useState(0);
  const [dropping, setDropping] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  // The editor owns its own DOM; React renders the element empty.
  useLayoutEffect(() => {
    const el = editorElRef.current;
    if (!el) return;
    const ed = createMentionEditor(el, {
      placeholder,
      onChange: (next) => {
        setText(next);
        setNotice(null);
        if (phaseRef.current.kind !== "idle" && phaseRef.current.kind !== "countdown" && phaseRef.current.kind !== "sending") {
          setPhase({ kind: "idle" });
        }
      },
      onQuery: setMentionQuery,
      isMenuOpen: () => menuOpenRef.current,
      nameFor: (pubkey) => {
        const p =
          candidatesRef.current?.find((c) => c.pubkey === pubkey) ?? getCachedProfile(pubkey);
        return p ? mentionName(p) : null;
      },
      loadName: (pubkey) =>
        fetchProfile(pubkey).then((p) => (p ? mentionName(p) : null)),
      onNotice: setNotice,
    });
    editorRef.current = ed;
    ed.setText(textRef.current);
    return () => {
      ed.destroy();
      editorRef.current = null;
    };
    // Built once per element; the placeholder is kept in step below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    editorRef.current?.setPlaceholder(placeholder);
  }, [placeholder]);

  // A different thread: bring back its own draft.
  const firstKey = useRef(draftKey);
  useEffect(() => {
    if (firstKey.current === draftKey) return;
    firstKey.current = draftKey;
    // A countdown for the other draft must not send this one.
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
    const draft = saveDraft ? readDraft(draftKey) : "";
    setText(draft);
    editorRef.current?.setText(draft);
    setMentionQuery(null);
    setPhase({ kind: "idle" });
  }, [draftKey, saveDraft]);

  useEffect(() => {
    if (saveDraft) writeStorage(DRAFT_PREFIX + draftKey, text);
  }, [draftKey, text, saveDraft]);

  // Suggestions, in order: people in this thread, then people you follow
  // (both matched on this device, at once), then from two letters on a
  // Brainstorm search for everyone else, appended when it answers.
  const query = mentionQuery;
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

  const pickMention = (profile: NostrProfile) => {
    editorRef.current?.pick({ pubkey: profile.pubkey, name: mentionName(profile) });
  };

  const showMentions =
    mentionQuery !== null && (suggestions.length > 0 || searching || mentionQuery.length >= 2);
  menuOpenRef.current = showMentions;

  // The list opens upward, unless the scrolling panel around the box would
  // cut it off; then it opens under the text box instead.
  const [mentionsBelowAt, setMentionsBelowAt] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!showMentions) return;
    const ta = editorElRef.current;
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
    if (autoFocus) editorRef.current?.focus();
  }, [autoFocus, draftKey]);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };
  useEffect(() => clearTimer, []);

  const publish = useCallback(async () => {
    clearTimer();
    if (sendingRef.current) return; // Post-now and the timer can't both send
    const body = replyTextToPublish(textRef.current);
    const staged = getStagedImages(draftKey);
    if (!body && staged.length === 0 && !quote) {
      setPhase({ kind: "idle" });
      return;
    }
    sendingRef.current = true;
    setPhase({ kind: "sending", uploading: staged.length > 0 });
    try {
      const media = await uploadStagedImages(draftKey);
      if (media.length > 0) setPhase({ kind: "sending" });
      const full = withAttachments(body, media.map((m) => m.url), quote);
      const { relays } = await onPost(full, media);
      if (relays.length === 0) {
        setPhase({
          kind: "failed",
          message: `No relay accepted your ${noun}. It's still here; try again.`,
        });
        return;
      }
      writeStorage(LAST_SENT_PREFIX + draftKey, withAttachments(body, [], quote));
      // Here too: once closed, this composer won't save its emptied text.
      writeStorage(DRAFT_PREFIX + draftKey, "");
      removeStagedImages(draftKey, staged.map((i) => i.id));
      setText("");
      setQuote(null);
      editorRef.current?.setText("");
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
  }, [draftKey, noun, onPost, onPosted, quote]);

  const startSend = () => {
    const body = replyTextToPublish(text);
    if ((!body && images.length === 0 && !quote) || adding > 0 || disabled || body.length > maxLength) return;
    if (phase.kind === "countdown" || phase.kind === "sending") return;
    const isDuplicate =
      images.length === 0 &&
      withAttachments(body, [], quote) === readStorage(LAST_SENT_PREFIX + draftKey);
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
    editorRef.current?.focus();
  };

  const length = text.length;
  const characters = text.trim().length;
  const nearLimit = length >= maxLength * 0.8;
  const busy = phase.kind === "countdown" || phase.kind === "sending";
  const canSend =
    (Boolean(replyTextToPublish(text)) || images.length > 0 || quote !== null) &&
    adding === 0 &&
    length <= maxLength &&
    !disabled &&
    !busy;

  const onDraftRef = useRef(onDraft);
  onDraftRef.current = onDraft;
  useEffect(() => {
    onDraftRef.current?.({ text, quote, images });
  }, [text, quote, images]);
  const onBusyRef = useRef(onBusy);
  onBusyRef.current = onBusy;
  const occupied = busy || adding > 0;
  useEffect(() => {
    onBusyRef.current?.(occupied);
  }, [occupied]);

  // What goes out is on screen while the countdown runs.
  const showPreview = Boolean(renderPreview) && (previewing || busy);

  const addImages = async (files: File[]) => {
    if (disabled || busy || files.length === 0) return;
    setPhase({ kind: "idle" });
    setNotice(null);
    const room = Math.max(0, MAX_IMAGES - images.length - adding);
    const chosen = files.slice(0, room);
    if (chosen.length < files.length) setNotice(`Up to ${MAX_IMAGES} images per post.`);
    if (chosen.length === 0) return;
    // Looked up now, so Post doesn't wait on it.
    void ownBlossomServers();
    setAdding((n) => n + chosen.length);
    for (const file of chosen) {
      try {
        stageImage(draftKey, await prepareImage(file));
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "That image couldn't be added.");
      } finally {
        setAdding((n) => n - 1);
      }
    }
  };

  // Image and video links are offered as attachments. Saying no lasts
  // until the link is gone from the text.
  const [keptLinks, setKeptLinks] = useState<string[]>([]);
  const links = useMemo(() => attachableLinks(text), [text]);
  useEffect(() => {
    setKeptLinks((kept) => {
      const still = kept.filter((url) => links.includes(url));
      return still.length === kept.length ? kept : still;
    });
  }, [links]);
  const offeredLinks =
    disabled || busy || showPreview
      ? []
      : links
          .filter((url) => !keptLinks.includes(url))
          .slice(0, Math.max(0, MAX_IMAGES - images.length - adding));

  /** Swap the text for what's left once part of it became an attachment. */
  const replaceText = (rest: string) => {
    setText(rest);
    editorRef.current?.setText(rest);
    editorRef.current?.focus();
    const el = editorElRef.current;
    if (el) window.getSelection()?.selectAllChildren(el);
    window.getSelection()?.collapseToEnd();
  };

  // A post address that ended up in the text, last, is offered the same way.
  const [keptQuote, setKeptQuote] = useState<string | null>(null);
  const trailing = useMemo(() => (quotes ? takeTrailingQuote(text) : null), [quotes, text]);
  const offeredQuote =
    disabled || busy || showPreview || quote || trailing?.ref === keptQuote ? null : trailing;

  const attachQuote = (ref: string) => {
    setPhase({ kind: "idle" });
    setNotice(null);
    setQuote({ ref, first: false });
  };

  const attachLink = async (url: string) => {
    setNotice(null);
    setAdding((n) => n + 1);
    try {
      const image = await loadLink(url);
      const editor = editorRef.current;
      // Another draft may be open by now, or the link edited away.
      const rest = firstKey.current === draftKey ? withoutLink(textRef.current, url) : null;
      if (!editor || rest === null || !stageLinkedImage(draftKey, image)) return;
      replaceText(rest);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "That link couldn't be added.");
    } finally {
      setAdding((n) => n - 1);
    }
  };

  useEffect(() => {
    editorRef.current?.setDisabled(disabled || busy);
  }, [disabled, busy]);

  const quoteCard = quote && !showPreview && (
    <QuotedPost
      key="quote"
      quoteRef={quote.ref}
      controls={{
        first: quote.first,
        onMove:
          images.length > 0 ? () => setQuote({ ...quote, first: !quote.first }) : undefined,
        onRemove: () => {
          setQuote(null);
          editorRef.current?.focus();
        },
        disabled: disabled || busy,
      }}
    />
  );

  const imageStrip = (
    <ComposerImages
      key={`images-${draftKey}`}
      draftKey={draftKey}
      images={images}
      adding={adding}
      disabled={disabled || busy}
      onError={setNotice}
    />
  );

  return (
    <div
      className={`thread-composer-box${busy ? " busy" : ""}${dropping ? " dropping" : ""}`}
      onPasteCapture={(e) => {
        if (!quotes || quote || disabled || busy) return;
        if (!editorElRef.current?.contains(e.target as Node)) return;
        const ref = quoteFromPaste(e.clipboardData.getData("text/plain"));
        if (!ref) return;
        // Caught on the way down, before the editor pastes it as text.
        e.preventDefault();
        e.stopPropagation();
        attachQuote(ref);
      }}
      onPaste={(e) => {
        // Copied words often come with a picture of themselves: the words win.
        const files = imageFiles(e.clipboardData);
        if (files.length === 0 || e.clipboardData.getData("text/plain").trim()) return;
        e.preventDefault();
        void addImages(files);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        setDropping(false);
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        void addImages(imageFiles(e.dataTransfer));
      }}
    >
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
      {renderPreview && (
        <div className="tc-tabs">
          {[false, true].map((preview) => (
            <button
              key={String(preview)}
              type="button"
              className={`tc-tab${showPreview === preview ? " active" : ""}`}
              aria-pressed={showPreview === preview}
              disabled={busy}
              onClick={() => {
                setPreviewing(preview);
                setMentionQuery(null);
                setEmojiOpen(false);
              }}
            >
              {preview ? "Preview" : "Write"}
            </button>
          ))}
          {tabsEnd}
        </div>
      )}
      {showPreview && (
        <div className="tc-preview">
          {renderPreview?.(replyTextToPublish(text), images, quote)}
        </div>
      )}
      <div
        ref={editorElRef}
        className={`tc-input tc-editor${showPreview ? " tc-hidden" : ""}`}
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
            setMentionQuery(null);
            return;
          }
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            startSend();
          }
        }}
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
      {(offeredLinks.length > 0 || offeredQuote) && (
        <div className="tc-offers" role="group" aria-label="Attach pasted links">
          {offeredQuote && (
            <span className="tc-offer">
              <button
                type="button"
                className="tc-offer-attach"
                onClick={() => {
                  attachQuote(offeredQuote.ref);
                  replaceText(offeredQuote.head);
                }}
              >
                <TbPlus aria-hidden />
                Attach post
              </button>
              <button
                type="button"
                className="tc-offer-keep"
                aria-label="Keep it as text"
                title="Keep it as text"
                onClick={() => setKeptQuote(offeredQuote.ref)}
              >
                <TbX aria-hidden />
              </button>
            </span>
          )}
          {offeredLinks.map((url, i) => (
            <span key={`${url}-${i}`} className="tc-offer">
              <button
                type="button"
                className="tc-offer-attach"
                title={url}
                disabled={adding > 0}
                onClick={() => void attachLink(url)}
              >
                <TbPlus aria-hidden />
                Attach {mediaKind(url)}
              </button>
              <button
                type="button"
                className="tc-offer-keep"
                aria-label="Keep it as a link"
                title="Keep it as a link"
                onClick={() => {
                  setKeptLinks((kept) => [...kept, url]);
                  setNotice(null);
                }}
              >
                <TbX aria-hidden />
              </button>
            </span>
          ))}
        </div>
      )}
      {/* Keyed, so trading places moves them instead of starting them over. */}
      {quote?.first ? [quoteCard, imageStrip] : [imageStrip, quoteCard]}
      <div className="tc-row">
        <div className="tc-status" role="status" aria-live="polite">
          {phase.kind === "countdown" && <span>Tap Post to send now</span>}
          {phase.kind === "sending" && (
            <span>
              {phase.uploading ? `Uploading image${images.length === 1 ? "" : "s"}…` : "Posting…"}
            </span>
          )}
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
          {phase.kind === "idle" && notice && <span className="tc-warn">{notice}</span>}
          {phase.kind === "idle" && !notice && (
            <span className="tc-hint">
              {showCount && characters > 0 ? (
                `${characters.toLocaleString()} character${characters === 1 ? "" : "s"}`
              ) : (
                <>
                  Public on Nostr<span className="tc-hint-keys">&nbsp;·</span>{" "}
                  <span className="tc-hint-keys">⌘/Ctrl+Enter to post</span>
                </>
              )}
            </span>
          )}
        </div>
        {nearLimit && (
          <span className={`tc-counter${length >= maxLength ? " full" : ""}`}>
            {length}/{maxLength}
          </span>
        )}
        <input
          ref={fileRef}
          type="file"
          accept={IMAGE_TYPES.join(",")}
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = ""; // the same file can be picked again
            void addImages(files);
          }}
        />
        <button
          type="button"
          className="emoji-button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => fileRef.current?.click()}
          disabled={disabled || busy || images.length + adding >= MAX_IMAGES}
          aria-label="Add images"
          title="Add images"
        >
          <TbPhoto aria-hidden />
        </button>
        <EmojiButton
          open={emojiOpen}
          onToggle={() => {
            setEmojiOpen((o) => !o);
            setGifsOpen(false);
          }}
          disabled={disabled || busy || showPreview}
        />
        {gifWords && (
          <GifButton
            open={gifsOpen}
            onToggle={() => {
              setGifsOpen((o) => !o);
              setEmojiOpen(false);
            }}
            disabled={disabled || busy || images.length + adding >= MAX_IMAGES}
          />
        )}
        {tools}
      </div>
      {toolPanel}
      <div className="tc-actions">
        {phase.kind === "countdown" ? (
          <>
            <button type="button" className="tc-btn cancel" onClick={cancelCountdown}>
              Cancel
            </button>
            {/* The button fills as the countdown runs, the way ZapCooking's does;
                tapping it posts right away. */}
            <button
              type="button"
              className="tc-btn primary countdown"
              style={{ "--tc-countdown": `${sendDelaySeconds}s` } as CSSProperties}
              onClick={() => void publish()}
              aria-label={`Post now (posting in ${phase.left} seconds)`}
            >
              <span className="tc-btn-fill" aria-hidden="true" />
              <span className="tc-btn-label">Post ({phase.left}s)</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="tc-btn primary"
              onClick={startSend}
              disabled={!canSend}
            >
              {phase.kind === "sending" ? "Posting…" : "Post"}
            </button>
          </>
        )}
      </div>
      {gifsOpen && gifWords && !busy && (
        <GifPanel
          words={gifWords}
          onPick={(gif) => {
            stageLinkedImage(draftKey, gif);
            setPhase({ kind: "idle" });
            setGifsOpen(false);
          }}
          onClose={() => setGifsOpen(false)}
        />
      )}
      {emojiOpen && (
        <EmojiPanel
          onPick={(emoji) => {
            editorRef.current?.insertText(emoji);
            setEmojiOpen(false);
          }}
          onClose={() => {
            setEmojiOpen(false);
            editorRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}
