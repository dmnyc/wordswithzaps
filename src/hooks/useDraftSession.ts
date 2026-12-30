import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteDraft,
  hasContent,
  holdDraft,
  listDrafts,
  markDraft,
  newDraftId,
  readDraft,
  saveDraft,
  type DraftContent,
  type NoteDraft,
} from "../composer/noteDrafts";
import {
  getStagedImages,
  removeStagedImages,
  restoreStagedImages,
} from "../composer/stagedImages";

/** After typing stops, as in Sidecar. */
const SAVE_AFTER_MS = 400;
/** Storage that doesn't answer mustn't keep the composer from opening. */
const LOAD_LIMIT_MS = 3000;

const empty = (): DraftContent => ({ text: "", quote: null, images: [] });

export type SavedState = "saved" | "failed" | null;

/**
 * The draft being written: opens the one left last time, saves it as it's
 * written, and trades it for another. `stagedKey` is where its pictures are.
 */
export function useDraftSession(pubkey: string, stagedKey: string) {
  /** The draft on screen; null until storage has answered. */
  const [id, setId] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedState>(null);
  const idRef = useRef("");
  const content = useRef<DraftContent>(empty());
  const letGo = useRef<(() => void) | null>(null);
  const timer = useRef<number | null>(null);
  const unsaved = useRef(false);
  const writing = useRef<Promise<boolean>>(Promise.resolve(true));
  /** Posted: what the composer clears afterwards isn't an edit. */
  const done = useRef(false);

  const stopTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  /** Writes what isn't stored yet. False when that failed. */
  const flush = useCallback((): Promise<boolean> => {
    stopTimer();
    if (!unsaved.current) return writing.current;
    unsaved.current = false;
    const draft = {
      ...content.current,
      id: idRef.current,
      pubkey,
      savedAt: Date.now(),
      resume: true,
    };
    const kept = hasContent(draft);
    const written = (kept ? saveDraft(draft) : deleteDraft(draft.id)).then(
      () => {
        if (idRef.current === draft.id && !done.current) setSaved(kept ? "saved" : null);
        return true;
      },
      (err) => {
        console.warn("Couldn't save the draft:", err);
        if (idRef.current === draft.id && !done.current) {
          unsaved.current = true;
          setSaved("failed");
        }
        return false;
      },
    );
    writing.current = written;
    return written;
  }, [pubkey]);

  const show = useCallback(
    (draft: NoteDraft | null, hold: (() => void) | null, newId = newDraftId()) => {
      letGo.current?.();
      letGo.current = hold;
      restoreStagedImages(stagedKey, draft?.images ?? []);
      content.current = {
        text: draft?.text ?? "",
        quote: draft?.quote ?? null,
        images: getStagedImages(stagedKey),
      };
      stopTimer();
      unsaved.current = false;
      writing.current = Promise.resolve(true);
      done.current = false;
      idRef.current = draft?.id ?? newId;
      setSaved(draft ? "saved" : null);
      setId(idRef.current);
    },
    [stagedKey],
  );

  const showBlank = useCallback(async () => {
    const newId = newDraftId();
    show(null, await holdDraft(newId), newId);
  }, [show]);

  useEffect(() => {
    let live = true;
    const start = async () => {
      for (const { id: found, resume } of await listDrafts(pubkey)) {
        if (!resume || !live) continue;
        // One being written in another tab stays there.
        const hold = await holdDraft(found);
        if (!hold) continue;
        const draft = await readDraft(found).catch(() => null);
        if (live && draft) return { draft, hold };
        hold();
      }
      return null;
    };
    let late = false;
    const limit = new Promise<null>((resolve) =>
      window.setTimeout(() => {
        late = true;
        resolve(null);
      }, LOAD_LIMIT_MS),
    );
    const started = start().catch(() => null);
    void started.then((s) => {
      if (late || !live) s?.hold();
    });
    void Promise.race([started, limit]).then((s) => {
      if (!live) return;
      if (s) show(s.draft, s.hold);
      else void showBlank();
    });

    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    const onLeave = () => void flush();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onLeave);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onLeave);
      const hold = letGo.current;
      letGo.current = null;
      // Held until it's written, so another tab can't open the older text.
      void flush().then(() => hold?.());
      removeStagedImages(stagedKey, getStagedImages(stagedKey).map((i) => i.id));
    };
  }, [pubkey, stagedKey, flush, show, showBlank]);

  const edit = useCallback(
    (next: DraftContent) => {
      const was = content.current;
      if (done.current) return;
      if (next.text === was.text && next.quote === was.quote && next.images === was.images) return;
      content.current = next;
      unsaved.current = true;
      stopTimer();
      timer.current = window.setTimeout(() => void flush(), SAVE_AFTER_MS);
    },
    [flush],
  );

  /** Sets the note aside and starts an empty one. False if it couldn't be saved. */
  const startNew = useCallback(async () => {
    if (!(await flush())) return false;
    if (hasContent(content.current)) await markDraft(idRef.current, false);
    await showBlank();
    return true;
  }, [flush, showBlank]);

  /** Trades the note for a saved one. False if that can't be opened, or this can't be saved. */
  const open = useCallback(
    async (wanted: string) => {
      if (wanted === idRef.current) return true;
      if (!(await flush())) return false;
      const hold = await holdDraft(wanted);
      if (!hold) return false;
      const draft = await readDraft(wanted).catch(() => null);
      if (!draft) {
        hold();
        return false;
      }
      if (hasContent(content.current)) await markDraft(idRef.current, false);
      await markDraft(wanted, true);
      show(draft, hold);
      return true;
    },
    [flush, show],
  );

  const remove = useCallback(
    async (gone: string) => {
      if (gone !== idRef.current) return deleteDraft(gone);
      stopTimer();
      await writing.current;
      await deleteDraft(gone);
      await showBlank();
    },
    [showBlank],
  );

  /** It went out: the draft goes, and nothing the composer clears brings it back. */
  const posted = useCallback(() => {
    stopTimer();
    unsaved.current = false;
    done.current = true;
    deleteDraft(idRef.current).catch((err) => console.warn("Couldn't clear the draft:", err));
  }, []);

  return { id, saved, content, edit, flush, startNew, open, remove, posted, startOver: showBlank };
}
