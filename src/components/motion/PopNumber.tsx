import { useLayoutEffect, useRef, useState } from "react";

interface PopNumberProps {
  value: number;
  className?: string;
}

/**
 * Renders a number and re-enters its digits with a short blurred slide each
 * time the value changes. The first render is static.
 */
export function PopNumber({ value, className }: PopNumberProps) {
  const previous = useRef(value);
  const [run, setRun] = useState(0);

  // Layout effect so the new digits never paint un-animated for a frame.
  useLayoutEffect(() => {
    if (previous.current === value) return;
    previous.current = value;
    setRun((n) => n + 1);
  }, [value]);

  const digits = value.toLocaleString().split("");
  const stagger = (i: number) => {
    // Left to right; only the last three digits are staggered.
    return String(Math.max(0, i - (digits.length - 3)));
  };

  return (
    <span
      // Remounting restarts the animation on every change.
      key={run}
      className={`t-digit-group${run > 0 ? " is-animating" : ""}${className ? ` ${className}` : ""}`}
    >
      {digits.map((d, i) => (
        <span key={i} className="t-digit" data-stagger={stagger(i)}>
          {d}
        </span>
      ))}
    </span>
  );
}

export default PopNumber;
