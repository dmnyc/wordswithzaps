import { useEffect, useState } from "react";
import { listDrafts, openDrafts, subscribeDrafts, type NoteDraft } from "../composer/noteDrafts";

export interface ListedDraft extends NoteDraft {
  /** Open in the composer, in this tab or another. */
  open: boolean;
}

/** An account's saved notes, newest first, kept current across tabs. */
export function useNoteDrafts(pubkey: string): ListedDraft[] {
  const [drafts, setDrafts] = useState<ListedDraft[]>([]);
  useEffect(() => {
    let live = true;
    let latest = 0;
    const load = async () => {
      const mine = ++latest;
      try {
        const found = await listDrafts(pubkey);
        const open = await openDrafts(found.map((d) => d.id));
        if (live && mine === latest) setDrafts(found.map((d) => ({ ...d, open: open.has(d.id) })));
      } catch {
        // storage blocked: nothing was saved either
      }
    };
    void load();
    const stop = subscribeDrafts(() => void load());
    return () => {
      live = false;
      stop();
    };
  }, [pubkey]);
  return drafts;
}
