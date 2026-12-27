import { useEffect, useRef } from "react";
import { playConfetti } from "../effects/confettiCanvas";
import type { ConfettiShowName } from "../effects/confettiPhysics";

export function ConfettiCanvas({ show }: { show: ConfettiShowName }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    return playConfetti(canvasRef.current, show);
  }, [show]);

  return <canvas ref={canvasRef} className="confetti-canvas" aria-hidden="true" />;
}
