import { useEffect, useRef, useState } from "react";

const SWAP_MS = 150; // matches --text-swap-dur

interface SwapTextProps {
  text: string;
  className?: string;
}

/**
 * Swaps text in place: the old text blurs up and out, the new text blurs up
 * from below. The first render is static.
 */
export function SwapText({ text, className }: SwapTextProps) {
  const [shown, setShown] = useState(text);
  const [phase, setPhase] = useState<"idle" | "exit" | "enter-start">("idle");
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (text === shown) {
      // The text changed back before the swap finished: show it again.
      setPhase((p) => (p === "exit" ? "idle" : p));
      return;
    }
    setPhase("exit");
    const timer = window.setTimeout(() => {
      setShown(text);
      setPhase("enter-start");
    }, SWAP_MS);
    return () => window.clearTimeout(timer);
  }, [text, shown]);

  useEffect(() => {
    if (phase !== "enter-start") return;
    // Reflow so the enter-start styles apply before transitioning back.
    void ref.current?.offsetWidth;
    const frame = requestAnimationFrame(() => setPhase("idle"));
    return () => cancelAnimationFrame(frame);
  }, [phase]);

  const phaseClass =
    phase === "exit" ? " is-exit" : phase === "enter-start" ? " is-enter-start" : "";

  return (
    <span ref={ref} className={`t-text-swap${phaseClass}${className ? ` ${className}` : ""}`}>
      {shown}
    </span>
  );
}

export default SwapText;
