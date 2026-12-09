/**
 * The composers' emoji picker, ported from Sidecar's: a search field, one tab
 * per group (each tab is its group's first emoji), and the group's emoji as a
 * grid. One group at a time, since every cell is a real button and all 1,914
 * at once is a visible hitch; search reads across every group. The table is
 * loaded the first time a picker opens. A pick goes in at the caret.
 */
import { useEffect, useRef, useState } from "react";
import { TbMoodSmile, TbX } from "react-icons/tb";
import { indexEmoji, searchEmoji, type IndexedGroup, type IndexedEmoji } from "../composer/emojiSearch";
import "./EmojiPicker.css";

let groupsPromise: Promise<IndexedGroup[]> | null = null;
function loadGroups(): Promise<IndexedGroup[]> {
  groupsPromise ??= import("../composer/emojiData").then((m) => indexEmoji(m.default));
  // A failed chunk load can be retried on the next open.
  groupsPromise.catch(() => {
    groupsPromise = null;
  });
  return groupsPromise;
}

export function EmojiButton({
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
      // Held on mousedown so the editor keeps its caret.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onToggle}
      disabled={disabled}
      aria-label="Emoji"
      aria-expanded={open}
      title="Emoji"
    >
      <TbMoodSmile aria-hidden />
    </button>
  );
}

export function EmojiPanel({
  onPick,
  onClose,
}: {
  onPick: (emoji: string) => void;
  onClose: () => void;
}) {
  const [groups, setGroups] = useState<IndexedGroup[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<IndexedEmoji[] | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    loadGroups()
      .then((g) => live && setGroups(g))
      .catch(() => live && setFailed(true));
    inputRef.current?.focus();
    return () => {
      live = false;
    };
  }, []);

  // Debounced: a query runs over every name in the table.
  useEffect(() => {
    if (!groups) return;
    if (!query.trim()) {
      setHits(null);
      return;
    }
    const t = window.setTimeout(() => setHits(searchEmoji(groups, query)), 120);
    return () => window.clearTimeout(t);
  }, [groups, query]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [active, hits]);

  const rows = hits ?? groups?.[active]?.[1] ?? [];

  return (
    <div
      className="emoji-panel"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="emoji-panel-head">
        <input
          ref={inputRef}
          className="emoji-panel-search"
          type="search"
          placeholder="Search emoji"
          aria-label="Search emoji"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="button" className="emoji-panel-close" onClick={onClose} aria-label="Close emoji picker">
          <TbX aria-hidden />
        </button>
      </div>
      {groups && (
        <div className="emoji-tabs" role="tablist">
          {groups.map(([name, groupRows], i) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={!hits && i === active}
              className={`emoji-tab${!hits && i === active ? " active" : ""}`}
              title={name}
              aria-label={name}
              onClick={() => {
                setQuery("");
                setHits(null);
                setActive(i);
              }}
            >
              {groupRows[0]?.[0] ?? "•"}
            </button>
          ))}
        </div>
      )}
      <div className="emoji-scroll" ref={scrollRef}>
        {failed ? (
          <p className="emoji-note">Couldn&apos;t load the emoji. Close and try again.</p>
        ) : !groups ? (
          <p className="emoji-note">Loading…</p>
        ) : hits && hits.length === 0 ? (
          <p className="emoji-note">No emoji matches that.</p>
        ) : (
          <div className="emoji-grid">
            {rows.map(([ch, name]) => (
              <button
                key={ch}
                type="button"
                className="emoji-cell"
                title={name}
                aria-label={name}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onPick(ch)}
              >
                {ch}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
