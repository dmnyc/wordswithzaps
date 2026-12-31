/**
 * The game thread's GIF picker. It opens on GIFs for the last word played;
 * a word nobody has made a GIF of falls through to the one before it.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { TbGif, TbX } from "react-icons/tb";
import { gifChips, searchGifs, type Gif } from "../composer/gifSearch";
import Shimmer from "./motion/Shimmer";
import "./EmojiPicker.css";
import "./GifPicker.css";

const TYPING_PAUSE_MS = 350;
/** Words tried on opening before giving up. */
const MAX_TRIES = 4;
const COLUMN_WIDTH = 150;
const LOAD_MORE_PX = 160;

export function GifButton({
  open,
  onToggle,
  disabled,
}: {
  open: boolean;
  onToggle: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`emoji-button${open ? " on" : ""}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onToggle}
      disabled={disabled}
      aria-label="GIFs"
      aria-expanded={open}
      title="GIFs"
    >
      <TbGif aria-hidden />
    </button>
  );
}

/** Packs GIFs of every shape into columns, each into the shortest so far. */
function pack(gifs: Gif[], count: number): Gif[][] {
  const columns: Gif[][] = Array.from({ length: count }, () => []);
  const heights = columns.map(() => 0);
  for (const gif of gifs) {
    const i = heights.indexOf(Math.min(...heights));
    columns[i].push(gif);
    heights[i] += gif.height / gif.width;
  }
  return columns;
}

export function GifPanel({
  words,
  onlyWords = false,
  onPick,
  onClose,
}: {
  /** The game's latest words, newest first. */
  words: string[];
  /** Offer just these, not the usual topics too. */
  onlyWords?: boolean;
  onPick: (gif: Gif) => void;
  onClose: () => void;
}) {
  // Kept from when it opened: a move arriving meanwhile doesn't swap the GIFs.
  const [chips] = useState(() => (onlyWords ? words : gifChips(words)));
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const [gifs, setGifs] = useState<Gif[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [columns, setColumns] = useState(2);
  const request = useRef<AbortController | null>(null);
  const grid = useRef<HTMLDivElement>(null);

  const load = useCallback(async (queries: string[], offset: number) => {
    request.current?.abort();
    const mine = new AbortController();
    request.current = mine;
    setLoading(true);
    setNote(null);
    if (offset === 0) {
      setGifs([]);
      setNext(null);
      grid.current?.scrollTo({ top: 0 });
    }
    try {
      for (const q of queries) {
        setQuery(q);
        const page = await searchGifs(q, offset, mine.signal);
        if (mine.signal.aborted) return;
        if (offset === 0 && page.gifs.length === 0) continue;
        setGifs((had) => {
          const seen = new Set(offset === 0 ? [] : had.map((g) => g.url));
          const fresh = page.gifs.filter((g) => !seen.has(g.url) && seen.add(g.url));
          return offset === 0 ? fresh : [...had, ...fresh];
        });
        setNext(page.next);
        return;
      }
      setNote("No GIFs found.");
    } catch (err) {
      if (!mine.signal.aborted) {
        setNote(err instanceof Error ? err.message : "Couldn't load GIFs. Try again.");
      }
    } finally {
      if (request.current === mine) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(chips.slice(0, MAX_TRIES), 0);
    return () => request.current?.abort();
  }, [chips, load]);

  // Searched once typing pauses.
  useEffect(() => {
    const q = typed.trim();
    if (!q) return;
    const t = window.setTimeout(() => void load([q], 0), TYPING_PAUSE_MS);
    return () => window.clearTimeout(t);
  }, [typed, load]);

  useEffect(() => {
    const el = grid.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      setColumns(Math.max(2, Math.min(5, Math.round(el.clientWidth / COLUMN_WIDTH)))),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const loadMore = useCallback(() => {
    const el = grid.current;
    if (!el || loading || next === null || note) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - LOAD_MORE_PX) void load([query], next);
  }, [load, loading, next, note, query]);
  // A page too short to scroll fires no scroll event.
  useEffect(loadMore, [loadMore, gifs]);

  return (
    <div
      className="emoji-panel gif-panel"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="emoji-panel-head">
        <input
          className="emoji-panel-search"
          type="search"
          placeholder="Search GIFs"
          aria-label="Search GIFs"
          autoComplete="off"
          spellCheck={false}
          maxLength={100}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <button type="button" className="emoji-panel-close" onClick={onClose} aria-label="Close GIF picker">
          <TbX aria-hidden />
        </button>
      </div>
      <div className="gif-chips">
        {chips.map((chip) => (
          <button
            key={chip}
            type="button"
            className={`gif-chip${chip === query ? " active" : ""}`}
            aria-pressed={chip === query}
            onClick={() => {
              setTyped("");
              void load([chip], 0);
            }}
          >
            {chip}
          </button>
        ))}
      </div>
      <div className="emoji-scroll gif-grid" ref={grid} onScroll={loadMore} aria-busy={loading}>
        {pack(gifs, columns).map((column, i) => (
          <div key={i} className="gif-column">
            {column.map((gif) => (
              <button
                key={gif.url}
                type="button"
                className="gif-cell"
                aria-label={gif.name}
                title={gif.alt || undefined}
                onClick={() => onPick(gif)}
              >
                <img
                  src={gif.preview}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  style={{ aspectRatio: `${gif.width} / ${gif.height}` }}
                />
              </button>
            ))}
          </div>
        ))}
        {gifs.length === 0 && (
          <p className="emoji-note gif-note" role="status">
            {note ?? <Shimmer text="Loading GIFs…" />}
          </p>
        )}
      </div>
      <p className="gif-credit">
        GIFs from{" "}
        <a href="https://nostr.build" target="_blank" rel="noopener noreferrer">
          nostr.build
        </a>
      </p>
    </div>
  );
}
