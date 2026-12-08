import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

interface SlidingTabsProps<T extends string> {
  tabs: { id: T; label: ReactNode }[];
  active: T;
  onChange: (id: T) => void;
  className?: string;
  tabClassName?: string;
}

/**
 * Tab row whose underline slides to the selected tab. The first position is
 * written without a transition so it doesn't slide in from the left edge.
 */
export function SlidingTabs<T extends string>({
  tabs,
  active,
  onChange,
  className,
  tabClassName,
}: SlidingTabsProps<T>) {
  const rowRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef(new Map<T, HTMLButtonElement>());
  const [indicator, setIndicator] = useState<{ x: number; w: number; animate: boolean } | null>(
    null,
  );

  const activeRef = useRef(active);
  activeRef.current = active;

  const measure = (animate: boolean) => {
    const el = tabRefs.current.get(activeRef.current);
    if (!el) return;
    setIndicator((prev) => ({
      x: el.offsetLeft,
      w: el.offsetWidth,
      // Never animate the very first placement.
      animate: animate && prev !== null,
    }));
  };

  // Slide when the selected tab changes.
  useLayoutEffect(() => {
    measure(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, tabs.length]);

  // Snap (no slide) when the row resizes, e.g. a tab label's count changes.
  useEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    let first = true;
    const observer = new ResizeObserver(() => {
      // The observer fires once on observe; that isn't a resize.
      if (first) {
        first = false;
        return;
      }
      measure(false);
    });
    observer.observe(row);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div ref={rowRef} className={`t-tabs-line${className ? ` ${className}` : ""}`} role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          ref={(el) => {
            if (el) tabRefs.current.set(tab.id, el);
            else tabRefs.current.delete(tab.id);
          }}
          type="button"
          role="tab"
          aria-selected={tab.id === active}
          className={`${tabClassName ?? ""}${tab.id === active ? " active" : ""}`}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
      {indicator && (
        <span
          className="t-tabs-line-indicator"
          aria-hidden="true"
          style={{
            width: indicator.w,
            transform: `translateX(${indicator.x}px)`,
            transition: indicator.animate ? undefined : "none",
          }}
        />
      )}
    </div>
  );
}

export default SlidingTabs;
