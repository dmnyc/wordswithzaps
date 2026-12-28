import { useEffect, useRef } from "react";
import { prefersCalm } from "../utils/calm";
import { playConfetti } from "../effects/confettiCanvas";
import type { ConfettiShowName } from "../effects/confettiPhysics";

export function ConfettiCanvas({ show }: { show: ConfettiShowName }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    if (prefersCalm()) return;
    return playConfetti(canvasRef.current, show);
  }, [show]);

  return <canvas ref={canvasRef} className="confetti-canvas" aria-hidden="true" />;
}
