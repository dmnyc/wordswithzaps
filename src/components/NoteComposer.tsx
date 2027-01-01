/**
 * Write a standalone kind 1 note, such as an announcement from the app, laid
 * out like Sidecar's basic composer. Only the announcer's key gets the button
 * for it (settings/earlyAccess.ts). The editor, mentions, emoji and images are
 * the reply composer's; this adds who is posting, a preview, the post options
 * and a receipt. What's written is saved in this browser as you go, like
 * Sidecar's drafts (hooks/useDraftSession.ts).
 */
import { useState } from "react";
import { nip19 } from "nostr-tools";
import { TbAlertTriangle, TbCheck, TbDots, TbFolder } from "react-icons/tb";
import { hasContent } from "../composer/noteDrafts";
import { splitQuotes, type AttachedQuote } from "../composer/quote";
import type { StagedImage } from "../composer/stagedImages";
import { useDraftSession, type SavedState } from "../hooks/useDraftSession";
import { useNoteDrafts } from "../hooks/useNoteDrafts";
import { nameOf, shortNpub, useProfile } from "../hooks/useProfile";
import { linkBareRefs, publishNote, type PostedNote } from "../nostr/notePost";
import { getDefaultNostrClient } from "../settings/appSettings";
import { isBlockLink, mediaKind, splitNoteContent, trimAroundBlocks } from "../utils/noteContent";
import { nostrClientById, noteLinkIn } from "../utils/nostrClients";
import { sitePathOf } from "../utils/shareUrl";
import LinkCard from "./LinkCard";
import Modal from "./Modal";
import NoteLink from "./NoteLink";
import QuotedPost, { MentionName } from "./QuotedPost";
import SavedDrafts from "./SavedDrafts";
import ThreadComposer from "./ThreadComposer";
import UserAvatar from "./UserAvatar";
import "./NoteComposer.css";

const DRAFT_KEY = "note";
const COUNTDOWN_KEY = "wwz_note_countdown";
const COUNTDOWNS = [0, 5, 10, 15, 25, 30];
const DEFAULT_COUNTDOWN = 15;

function readCountdown(): number {
  try {
    const raw = localStorage.getItem(COUNTDOWN_KEY);
    if (raw !== null && COUNTDOWNS.includes(Number(raw))) return Number(raw);
  } catch {
    // storage blocked
  }
  return DEFAULT_COUNTDOWN;
}

/** Links to this site preview as the card other apps will show. */
const hasCard = (url: string) => mediaKind(url) === null && sitePathOf(url) !== null;
const isBlock = (url: string) => hasCard(url) || isBlockLink(url);

function NotePreview({
  text,
  images,
  quote,
}: {
  text: string;
  images: StagedImage[];
  quote: AttachedQuote | null;
}) {
  if (!text && images.length === 0 && !quote) {
    return <p className="nc-empty">Nothing to preview yet.</p>;
  }
  const attached = quote && <QuotedPost quoteRef={quote.ref} />;
  return (
    <>
      {splitQuotes(linkBareRefs(text)).map((part, i) =>
        part.type === "quote" ? (
          <QuotedPost key={i} quoteRef={part.ref} />
        ) : (
          trimAroundBlocks(splitNoteContent(part.text), isBlock).map((seg, j) =>
            seg.type === "link" ? (
              hasCard(seg.url) ? (
                <LinkCard key={`${i}-${j}-${seg.url}`} url={seg.url} />
              ) : (
                <NoteLink key={`${i}-${j}`} url={seg.url} />
              )
            ) : seg.type === "mention" ? (
              <MentionName key={`${i}-${j}`} pubkey={seg.pubkey} />
            ) : (
              <span key={`${i}-${j}`}>{seg.text}</span>
            ),
          )
        ),
      )}
      {quote?.first && attached}
      {images.map((image) =>
        image.video ? (
          <video key={image.id} className="nc-preview-image" src={image.preview} aria-label={image.alt} controls playsInline />
        ) : (
          <img key={image.id} className="nc-preview-image" src={image.preview} alt={image.alt} />
        ),
      )}
      {!quote?.first && attached}
    </>
  );
}

function Receipt({
  note,
  relays,
  onAnother,
}: {
  note: PostedNote;
  relays: string[];
  onAnother: () => void;
}) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const client = nostrClientById(getDefaultNostrClient());
  const href = noteLinkIn(client, { id: note.id, relays: relays.slice(0, 3), author: note.author });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        nip19.neventEncode({ id: note.id, relays: relays.slice(0, 3), author: note.author }),
      );
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <div className="nc-receipt">
      <span className="nc-receipt-mark" aria-hidden="true">
        <TbCheck />
      </span>
      <h3>Your note is live.</h3>
      <details>
        <summary>
          Published to {relays.length} relay{relays.length === 1 ? "" : "s"}
        </summary>
        <ul>
          {relays.map((url) => (
            <li key={url}>{url.replace(/^wss:\/\//i, "").replace(/\/$/, "")}</li>
          ))}
        </ul>
      </details>
      {href && (
        <a className="tc-btn primary nc-open" href={href} target="_blank" rel="noreferrer noopener">
          Open in {client.name}
        </a>
      )}
      <div className="nc-receipt-more">
        <button type="button" className="tc-btn secondary" onClick={() => void copy()}>
          {copied === "yes" ? "Copied" : copied === "failed" ? "Couldn't copy" : "Copy event ID"}
        </button>
        <button type="button" className="tc-btn secondary" onClick={onAnother}>
          Write another
        </button>
      </div>
    </div>
  );
}

function SavedMark({ state }: { state: SavedState }) {
  return (
    <span className={`nc-saved${state === "failed" ? " failed" : ""}`} role="status">
      {state === "saved" && (
        <>
          <TbCheck aria-hidden /> Saved
        </>
      )}
      {state === "failed" && (
        <>
          <TbAlertTriangle aria-hidden /> Not saved
        </>
      )}
    </span>
  );
}

export default function NoteComposer({
  pubkey,
  onClose,
  publish = publishNote,
}: {
  pubkey: string;
  /** `kept`: what was written is waiting in Saved drafts. */
  onClose: (kept: boolean) => void;
  /** Swapped out by the demo page, which posts nothing. */
  publish?: typeof publishNote;
}) {
  const me = useProfile(pubkey);
  const [countdown, setCountdown] = useState(readCountdown);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [posted, setPosted] = useState<PostedNote | null>(null);
  const [relays, setRelays] = useState<string[]>([]);

  const draft = useDraftSession(pubkey, DRAFT_KEY);
  const drafts = useNoteDrafts(pubkey);
  const [listing, setListing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const others = drafts.filter((d) => d.id !== draft.id).length;

  const requestClose = async () => {
    if (posted) return onClose(false);
    if (busy) return;
    const kept = draft.id !== null && hasContent(draft.content.current);
    const stored = await draft.flush();
    if (kept && !stored && !window.confirm("This note couldn't be saved. Close it anyway?")) return;
    onClose(kept && stored);
  };

  const showDrafts = async () => {
    await draft.flush();
    setProblem(null);
    setListing(true);
  };

  /** Back to writing if it worked; otherwise the list says why not. */
  const leaveList = async (work: Promise<boolean>, message: string) => {
    const worked = await work.catch(() => false);
    setProblem(worked ? null : message);
    if (worked) setListing(false);
  };

  const startOver = () => {
    void draft.startOver();
    setPosted(null);
    setRelays([]);
    setOptionsOpen(false);
    setBusy(false);
  };

  const addRelay = (url: string) =>
    setRelays((prev) => (prev.includes(url) ? prev : [...prev, url]));

  return (
    <Modal
      open
      onClose={() => void requestClose()}
      ignoreOutsideClicks={!posted}
      title={listing ? "Saved drafts" : "New note"}
      actions={
        !posted &&
        !listing && (
          <button
            type="button"
            className="wwz-modal-close nc-drafts-btn"
            onClick={() => void showDrafts()}
            disabled={busy || draft.id === null}
            title="Saved drafts"
            aria-label={others ? `Saved drafts, ${others} more` : "Saved drafts"}
          >
            <TbFolder aria-hidden />
            {others > 0 && (
              <span className="nc-drafts-count" aria-hidden="true">
                {others}
              </span>
            )}
          </button>
        )
      }
      expandKey="note"
      className={posted || listing ? undefined : "nc-writing"}
    >
      {posted ? (
        <Receipt note={posted} relays={relays} onAnother={startOver} />
      ) : draft.id === null ? null : listing ? (
        <>
          {problem && (
            <p className="sd-full" role="alert">
              {problem}
            </p>
          )}
          <SavedDrafts
            drafts={drafts}
            currentId={draft.id}
            onOpen={(id) => void leaveList(draft.open(id), "That draft couldn't be opened.")}
            onDelete={(id) =>
              void draft.remove(id).catch(() => setProblem("That draft couldn't be deleted."))
            }
            onNew={() => void leaveList(draft.startNew(), "Your note couldn't be saved.")}
            onBack={() => setListing(false)}
          />
        </>
      ) : (
        <>
          <div className="nc-author">
            <UserAvatar src={me?.picture} className="nc-author-avatar" />
            <div className="nc-author-text">
              <span className="nc-author-label">Posting as</span>
              <span className="nc-author-name">{nameOf(me) || shortNpub(pubkey)}</span>
              {nameOf(me) && <span className="nc-author-npub">{shortNpub(pubkey)}</span>}
            </div>
          </div>
          <ThreadComposer
            key={draft.id}
            draftKey={DRAFT_KEY}
            saveDraft={false}
            initial={draft.content.current}
            onDraft={draft.edit}
            tabsEnd={<SavedMark state={draft.saved} />}
            noun="note"
            placeholder="What’s on your mind?"
            maxLength={Infinity}
            sendDelaySeconds={countdown}
            autoFocus
            showCount
            onBusy={setBusy}
            quotes
            renderPreview={(text, images, quote) => (
              <NotePreview text={text} images={images} quote={quote} />
            )}
            tools={
              <button
                type="button"
                className={`emoji-button${optionsOpen ? " on" : ""}`}
                aria-label="More options"
                aria-expanded={optionsOpen}
                title="More options"
                disabled={busy}
                onClick={() => setOptionsOpen((o) => !o)}
              >
                <TbDots aria-hidden />
              </button>
            }
            toolPanel={
              optionsOpen && !busy ? (
                <div className="nc-options">
                  <label className="nc-option">
                    <span>
                      <strong>Send countdown</strong>
                      <small>Time to review before it posts</small>
                    </span>
                    <select
                      value={countdown}
                      onChange={(e) => {
                        const secs = Number(e.target.value);
                        setCountdown(secs);
                        try {
                          localStorage.setItem(COUNTDOWN_KEY, String(secs));
                        } catch {
                          // storage blocked: it holds until this closes
                        }
                      }}
                    >
                      {COUNTDOWNS.map((secs) => (
                        <option key={secs} value={secs}>
                          {secs ? `${secs} seconds` : "Off"}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ) : null
            }
            onPost={async (text, media) => {
              setRelays([]);
              const note = await publish({ text, media }, addRelay);
              note.relays.forEach(addRelay);
              if (note.relays.length > 0) {
                draft.posted();
                setPosted(note);
              }
              return { relays: note.relays };
            }}
          />
        </>
      )}
    </Modal>
  );
}
