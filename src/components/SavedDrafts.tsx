/** The note composer's saved drafts, laid out like Sidecar's. */
import { useEffect, useState } from "react";
import { TbPencil, TbPlus, TbTrash } from "react-icons/tb";
import { draftAge, MAX_DRAFTS, refreshDrafts } from "../composer/noteDrafts";
import { splitQuotes } from "../composer/quote";
import type { ListedDraft } from "../hooks/useNoteDrafts";
import { linkBareRefs } from "../nostr/notePost";
import { splitNoteContent } from "../utils/noteContent";
import { shortLinkLabel } from "../utils/shareUrl";
import { MentionName } from "./QuotedPost";

const CONFIRM_MS = 4000;
const REFRESH_MS = 2000;

function Snippet({ draft }: { draft: ListedDraft }) {
  const words = splitQuotes(linkBareRefs(draft.text)).filter((p) => p.type === "text");
  if (words.length > 0 && draft.text.trim()) {
    return (
      <>
        {words.map((part, i) =>
          splitNoteContent(part.type === "text" ? part.text : "").map((seg, j) =>
            seg.type === "mention" ? (
              <MentionName key={`${i}-${j}`} pubkey={seg.pubkey} />
            ) : (
              <span key={`${i}-${j}`}>
                {seg.type === "link" ? shortLinkLabel(seg.url) : seg.text}
              </span>
            ),
          ),
        )}
      </>
    );
  }
  const count = draft.images.length;
  return <>{count > 0 ? `${count} image${count === 1 ? "" : "s"}` : "A quoted post"}</>;
}

function DraftRow({
  draft,
  current,
  onOpen,
  onDelete,
}: {
  draft: ListedDraft;
  current: boolean;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => setConfirming(false), CONFIRM_MS);
    return () => window.clearTimeout(timer);
  }, [confirming]);
  const elsewhere = draft.open && !current;
  const verb = current ? "Discard" : "Delete";
  return (
    <li className={`sd-row${current ? " current" : ""}${confirming ? " confirming" : ""}`}>
      <button
        type="button"
        className="sd-open"
        disabled={elsewhere}
        onClick={confirming ? onDelete : onOpen}
      >
        <span className="sd-when">
          {confirming
            ? `${verb} this draft?`
            : current
              ? "Open now"
              : elsewhere
                ? "Open in another tab"
                : draftAge(draft.savedAt)}
        </span>
        <span className="sd-text" dir="auto">
          {confirming ? `Tap again to ${verb.toLowerCase()}` : <Snippet draft={draft} />}
        </span>
      </button>
      {!elsewhere && (
        <button
          type="button"
          className="sd-delete"
          aria-label={`${verb} draft`}
          title={`${verb} draft`}
          onClick={confirming ? onDelete : () => setConfirming(true)}
        >
          <TbTrash aria-hidden />
        </button>
      )}
    </li>
  );
}

export default function SavedDrafts({
  drafts,
  currentId,
  onOpen,
  onDelete,
  onNew,
  onBack,
}: {
  drafts: ListedDraft[];
  currentId: string;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
  onBack: () => void;
}) {
  useEffect(() => {
    refreshDrafts();
    const timer = window.setInterval(refreshDrafts, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);
  const full = drafts.length >= MAX_DRAFTS;
  // The one on screen first, as the way back to it.
  const listed = [...drafts].sort(
    (a, b) => Number(b.id === currentId) - Number(a.id === currentId),
  );
  return (
    <div className="sd">
      {listed.length === 0 ? (
        <p className="nc-empty">No saved drafts in this browser.</p>
      ) : (
        <ul className="sd-list">
          {listed.map((draft) => (
            <DraftRow
              key={draft.id}
              draft={draft}
              current={draft.id === currentId}
              onOpen={() => onOpen(draft.id)}
              onDelete={() => onDelete(draft.id)}
            />
          ))}
        </ul>
      )}
      {full && <p className="sd-full">Saved drafts is full. Delete one to start another.</p>}
      <button type="button" className="tc-btn secondary sd-btn" onClick={onNew} disabled={full}>
        <TbPlus aria-hidden />
        New draft
      </button>
      <button type="button" className="tc-btn secondary sd-btn" onClick={onBack}>
        <TbPencil aria-hidden />
        Back to composer
      </button>
    </div>
  );
}
