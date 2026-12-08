import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { useNotifications } from "../hooks/useNotifications";
import { BellIcon, BellFilledIcon } from "./icons/NotificationIcons";
import NotificationPanel from "./NotificationPanel";
import { presenceClass, usePresence } from "../hooks/usePresence";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import "./NotificationBell.css";
import NotificationBadge from "./motion/NotificationBadge";

// On phones the panel opens as a full-screen sheet instead of a dropdown.
const SHEET_QUERY = "(max-width: 480px)";

function useIsSheet(): boolean {
  const [matches, setMatches] = useState(
    () => typeof window !== "undefined" && window.matchMedia(SHEET_QUERY).matches,
  );
  useEffect(() => {
    const query = window.matchMedia(SHEET_QUERY);
    const update = () => setMatches(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return matches;
}

interface NotificationBellProps {
  onOpenGame?: (gameId: string, opponentPubkey: string) => void;
}

export default function NotificationBell({ onOpenGame }: NotificationBellProps = {}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { totalUnread } = useNotifications();
  const panel = usePresence(open, 150);
  const isSheet = useIsSheet();
  useBodyScrollLock(open && isSheet);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      // The sheet covers the whole screen and closes from its own Close bar.
      if (isSheet) return;
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isSheet]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  const panelElement = panel.mounted ? (
    <NotificationPanel
      className={`t-dropdown ${presenceClass(panel.state)}`}
      variant={isSheet ? "sheet" : "dropdown"}
      onClose={() => setOpen(false)}
      onOpenGame={onOpenGame}
    />
  ) : null;

  return (
    <div className="notification-bell-wrap" ref={ref}>
      <button
        className="notification-bell-btn"
        onClick={() => setOpen((prev) => !prev)}
        title="Notifications"
        aria-label={totalUnread > 0 ? `Notifications, ${totalUnread} unread` : "Notifications"}
      >
        {totalUnread > 0 ? (
          <BellFilledIcon className="notification-bell-icon active" />
        ) : (
          <BellIcon className="notification-bell-icon" />
        )}
        <NotificationBadge
          count={totalUnread}
          className="notification-badge-anchor"
        />
      </button>
      {/* The nav's backdrop-filter traps position: fixed children, so the
          sheet renders at the document root. */}
      {isSheet && panelElement
        ? createPortal(panelElement, document.body)
        : panelElement}
    </div>
  );
}
