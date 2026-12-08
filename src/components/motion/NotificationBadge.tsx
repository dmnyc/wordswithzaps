import { useEffect, useState } from "react";
import { usePresence } from "../../hooks/usePresence";
import PopNumber from "./PopNumber";

/**
 * Unread count badge. Slides and pops in when the count goes above zero,
 * pops out when it drops to zero, and re-enters the digits when it changes.
 * Position it with `className` (it's absolutely positioned).
 */
export function NotificationBadge({ count, className }: { count: number; className?: string }) {
  const badge = usePresence(count > 0, 180);
  const [lastCount, setLastCount] = useState(count);
  useEffect(() => {
    if (count > 0) setLastCount(count);
  }, [count]);
  const shown = count > 0 ? count : lastCount;

  if (!badge.mounted) return null;
  return (
    <span
      className={`t-badge${className ? ` ${className}` : ""}`}
      data-open={badge.state === "open" ? "true" : "false"}
    >
      <span className="t-badge-dot notification-badge">
        {shown > 99 ? "99+" : <PopNumber value={shown} />}
      </span>
    </span>
  );
}

export default NotificationBadge;
