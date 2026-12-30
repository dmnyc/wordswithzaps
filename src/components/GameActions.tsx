import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { TbBulb, TbDots, TbDoorExit } from "react-icons/tb";
import { presenceClass, usePresence } from "../hooks/usePresence";
import "./GameActions.css";

export interface GameActionsProps {
  onShare?: () => void;
  onForfeit?: () => void;
  forfeitDisabled?: boolean;
  onShowRules?: () => void;
  onShowHistory?: () => void;
  moveCount?: number;
  onShowRelays?: () => void;
  onShowThread?: () => void;
  threadPostCount?: number;
  /** Posts you haven't seen; the badge. */
  threadUnreadCount?: number;
  onRefresh?: () => void;
  /** Spend this turn on a hint. */
  onSuggestSquare?: () => void;
  /** Not my turn, or nothing to suggest yet. The button stays, dimmed. */
  suggestDisabled?: boolean;
  suggestionsLeft?: number;
}

interface MenuItem {
  kind: "share" | "refresh" | "relays" | "forfeit";
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      className="action-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/**
 * The game header's buttons: the ones players use during play, and a menu for
 * everything else.
 */
export default function GameActions({
  onShare,
  onForfeit,
  forfeitDisabled = false,
  onShowRules,
  onShowHistory,
  moveCount = 0,
  onShowRelays,
  onShowThread,
  threadPostCount = 0,
  threadUnreadCount = 0,
  onRefresh,
  onSuggestSquare,
  suggestDisabled = false,
  suggestionsLeft,
}: GameActionsProps) {
  const suggestLabel =
    suggestionsLeft === undefined ? "Suggest a square" : `Suggest a square (${suggestionsLeft} left)`;
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = usePresence(menuOpen, 150);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      menuButtonRef.current?.focus();
    };
    // Capture: the board handles its own pointer events.
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  const choose = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };

  const items: MenuItem[] = [];
  if (onShare) {
    items.push({
      kind: "share",
      label: "Copy game link",
      onClick: onShare,
      icon: (
        <Icon>
          <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
          <path d="M16 6l-4-4-4 4M12 2v13" />
        </Icon>
      ),
    });
  }
  if (onRefresh) {
    items.push({
      kind: "refresh",
      label: "Refresh game",
      onClick: onRefresh,
      icon: (
        <Icon>
          <path d="M21 2v6h-6" />
          <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
          <path d="M3 22v-6h6" />
          <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
        </Icon>
      ),
    });
  }
  if (onShowRelays) {
    items.push({
      kind: "relays",
      label: "Relays",
      onClick: onShowRelays,
      icon: (
        <Icon>
          <path d="M1.42 9a16 16 0 0 1 21.16 0" />
          <path d="M5.5 13a10 10 0 0 1 13 0" />
          <path d="M9.58 17a5 5 0 0 1 4.84 0" />
          <circle cx="12" cy="21" r="1" fill="currentColor" stroke="none" />
        </Icon>
      ),
    });
  }
  if (onForfeit) {
    items.push({
      kind: "forfeit",
      label: "Forfeit game",
      onClick: onForfeit,
      disabled: forfeitDisabled,
      icon: <TbDoorExit className="action-icon" aria-hidden="true" />,
    });
  }
  // A menu of one is just an extra tap: show the item itself.
  const only = items.length === 1 ? items[0] : null;
  const threadLabel =
    threadUnreadCount > 0
      ? `Game thread, ${threadUnreadCount} new`
      : threadPostCount > 0
        ? `Game thread, ${threadPostCount} post${threadPostCount === 1 ? "" : "s"}`
        : "Game thread";
  const turns = `${moveCount} turn${moveCount === 1 ? "" : "s"}`;

  return (
    <>
      {onShowThread && (
        <button
          className="thread-btn"
          onClick={onShowThread}
          title="Game thread"
          aria-label={threadLabel}
          type="button"
        >
          <Icon>
            <path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.6 8.6 0 0 1-3.9-.9L3 21l1.9-5.1A8.4 8.4 0 0 1 12 3.1a8.4 8.4 0 0 1 9 8.4z" />
          </Icon>
          {threadUnreadCount > 0 && (
            <span className="thread-count-badge">
              {threadUnreadCount > 99 ? "99+" : threadUnreadCount}
            </span>
          )}
        </button>
      )}
      {onShowHistory && (
        <button
          className="history-btn"
          onClick={onShowHistory}
          title={moveCount > 0 ? `Move history (${turns})` : "Move history"}
          aria-label={moveCount > 0 ? `Move history, ${turns}` : "Move history"}
          type="button"
        >
          <Icon>
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5" />
            <path d="M12 7v5l3 2" />
          </Icon>
        </button>
      )}
      {onShowRules && (
        <button
          className="rules-btn"
          onClick={onShowRules}
          title="Game rules"
          aria-label="Game rules"
          type="button"
        >
          <Icon>
            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
            <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
            <path d="M9 7h7M9 11h7" />
          </Icon>
        </button>
      )}
      {onSuggestSquare && (
        <button
          className="hint-btn"
          onClick={onSuggestSquare}
          disabled={suggestDisabled}
          title={suggestLabel}
          aria-label={suggestLabel}
          type="button"
        >
          <TbBulb className="action-icon" aria-hidden="true" />
        </button>
      )}
      {only && (
        <button
          className={`game-only-btn ${only.kind}`}
          onClick={only.onClick}
          disabled={only.disabled}
          title={only.label}
          aria-label={only.label}
          type="button"
        >
          {only.icon}
        </button>
      )}
      {items.length > 1 && (
        <div className="game-menu-wrap" ref={menuRef}>
          <button
            className={`game-menu-btn ${menuOpen ? "open" : ""}`}
            onClick={() => setMenuOpen((open) => !open)}
            title="More"
            aria-label="More game options"
            aria-expanded={menuOpen}
            type="button"
            ref={menuButtonRef}
          >
            <TbDots className="action-icon" aria-hidden="true" />
          </button>
          {menu.mounted && (
            <div
              className={`game-menu t-dropdown ${presenceClass(menu.state)}`}
              data-origin="top-right"
            >
              {items.map((item) => (
                <Fragment key={item.kind}>
                  {item.kind === "forfeit" && <div className="game-menu-divider" />}
                  <button
                    className={`game-menu-item ${item.kind}`}
                    onClick={choose(item.onClick)}
                    disabled={item.disabled}
                    type="button"
                  >
                    {item.icon}
                    {item.label}
                  </button>
                </Fragment>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
