/**
 * Notes not posted yet, kept in this browser only. In IndexedDB rather than
 * localStorage, because a draft keeps its pictures too. Modeled on Sidecar's
 * saved drafts, without its copies on relays.
 *
 * The app may be open in several tabs, so each open draft is locked by the tab
 * that has it: the others list it, but can't open or delete it.
 */
import type { AttachedQuote } from "./quote";
import type { StagedImage } from "./stagedImages";

export interface NoteDraft {
  id: string;
  pubkey: string;
  text: string;
  quote: AttachedQuote | null;
  images: StagedImage[];
  savedAt: number;
  /** The note being written, which the composer opens with. False once set aside. */
  resume: boolean;
}

export type DraftContent = Pick<NoteDraft, "text" | "quote" | "images">;

/** New draft stops here; nothing is ever dropped to make room. */
export const MAX_DRAFTS = 50;

const DB_NAME = "wwz_note_drafts";
const DRAFTS = "drafts";
/** Files, apart from the words, so they're written once and not at every edit. */
const PICTURES = "pictures";

export const newDraftId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export const hasContent = (d: DraftContent) =>
  Boolean(d.text.trim()) || d.images.length > 0 || d.quote !== null;

export const newestFirst = (drafts: NoteDraft[]) =>
  [...drafts].sort((a, b) => b.savedAt - a.savedAt);

/** "Just now", "5m ago", "3h ago", "2d ago", then the date. */
export function draftAge(savedAt: number, now = Date.now()): string {
  const minutes = Math.floor((now - savedAt) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  if (minutes < 10_080) return `${Math.floor(minutes / 1440)}d ago`;
  return new Date(savedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// ---- storage ----

let opening: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(DRAFTS, { keyPath: "id" }).createIndex("pubkey", "pubkey");
      request.result.createObjectStore(PICTURES);
    };
    request.onsuccess = () => {
      const db = request.result;
      // The browser may close it, to free space for example: open it again.
      db.onclose = () => (opening = null);
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  }).catch((err) => {
    opening = null;
    throw err;
  });
  return opening;
}

/** Runs `work` in one transaction: all of it is stored, or none. */
async function transact<T>(
  mode: IDBTransactionMode,
  work: (drafts: IDBObjectStore, pictures: IDBObjectStore) => () => T,
): Promise<T> {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction([DRAFTS, PICTURES], mode);
    const result = work(tx.objectStore(DRAFTS), tx.objectStore(PICTURES));
    tx.oncomplete = () => resolve(result());
    tx.onabort = () => reject(tx.error ?? new Error("The draft couldn't be stored."));
  });
}

const picturesOf = (id: string) => IDBKeyRange.bound([id], [id, []]);

export async function saveDraft(draft: NoteDraft): Promise<void> {
  const record: NoteDraft = {
    ...draft,
    // A thumbnail's address dies with the page, unless it's a link.
    images: draft.images.map((image) => ({
      ...image,
      blob: undefined,
      uploading: undefined,
      preview: image.blob ? "" : image.preview,
    })),
  };
  await transact("readwrite", (drafts, pictures) => {
    drafts.put(record);
    const stored = pictures.getAllKeys(picturesOf(draft.id));
    stored.onsuccess = () => {
      const had = new Set(stored.result.map((key) => (key as string[])[1]));
      for (const { id, blob } of draft.images) {
        if (blob && !had.has(id)) pictures.put(blob, [draft.id, id]);
        had.delete(id);
      }
      had.forEach((id) => pictures.delete([draft.id, id]));
    };
    return () => undefined;
  });
  changed();
}

/** Sets a draft aside, or makes it the one the composer opens with. */
export async function markDraft(id: string, resume: boolean): Promise<void> {
  await transact("readwrite", (drafts) => {
    const found = drafts.get(id);
    found.onsuccess = () => {
      if (found.result) drafts.put({ ...found.result, resume });
    };
    return () => undefined;
  });
  changed();
}

export async function deleteDraft(id: string): Promise<void> {
  await transact("readwrite", (drafts, pictures) => {
    drafts.delete(id);
    pictures.delete(picturesOf(id));
    return () => undefined;
  });
  changed();
}

/** Every draft of an account, newest first. Their pictures come without the files. */
export async function listDrafts(pubkey: string): Promise<NoteDraft[]> {
  const found = await transact("readonly", (drafts) => {
    const all = drafts.index("pubkey").getAll(pubkey);
    return () => all.result as NoteDraft[];
  });
  return newestFirst(found);
}

/** One draft with its pictures' files, or null when it's gone. */
export async function readDraft(id: string): Promise<NoteDraft | null> {
  return transact("readonly", (drafts, pictures) => {
    const draft = drafts.get(id);
    const keys = pictures.getAllKeys(picturesOf(id));
    const blobs = pictures.getAll(picturesOf(id));
    return () => {
      const found = draft.result as NoteDraft | undefined;
      if (!found) return null;
      const files = new Map(
        keys.result.map((key, i) => [(key as string[])[1], blobs.result[i] as Blob]),
      );
      const images = found.images
        .map((image) => ({ ...image, blob: files.get(image.id) }))
        .filter((image) => image.blob || image.preview);
      return { ...found, images };
    };
  });
}

// ---- keeping lists current, here and in other tabs ----

const listeners = new Set<() => void>();
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(DB_NAME);
channel?.addEventListener("message", () => listeners.forEach((l) => l()));
// Node waits for an open channel before it exits, in tests.
(channel as { unref?: () => void } | null)?.unref?.();

function changed() {
  listeners.forEach((l) => l());
  channel?.postMessage(null);
}

/** Looks again: a tab that closes says nothing about the draft it had open. */
export const refreshDrafts = () => listeners.forEach((l) => l());

export function subscribeDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ---- one tab per open draft ----

const lockName = (id: string) => `wwz_note_draft_${id}`;
/** A lock let go a moment ago, as when the composer reopens, is worth a short wait. */
const LOCK_WAIT_MS = 300;

/** Holds a draft for this tab: returns how to let go, or null if another tab has it. */
export function holdDraft(id: string): Promise<(() => void) | null> {
  // Without locks there is nothing to ask; both tabs may write it, last one wins.
  if (!navigator.locks) return Promise.resolve(() => {});
  return new Promise((resolve) => {
    const giveUp = new AbortController();
    const timer = setTimeout(() => giveUp.abort(), LOCK_WAIT_MS);
    navigator.locks
      .request(lockName(id), { signal: giveUp.signal }, () => {
        clearTimeout(timer);
        return new Promise<void>((letGo) => resolve(letGo));
      })
      .catch(() => resolve(null));
  });
}

/** Which of these drafts a tab has open, this one's included. */
export async function openDrafts(ids: string[]): Promise<Set<string>> {
  if (!navigator.locks) return new Set();
  const { held = [] } = await navigator.locks.query();
  const names = new Set(held.map((lock) => lock.name));
  return new Set(ids.filter((id) => names.has(lockName(id))));
}
