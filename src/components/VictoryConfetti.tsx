import { useEffect, useRef } from "react";
import { playConfetti } from "../effects/confettiCanvas";

export function VictoryConfetti() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    return playConfetti(canvasRef.current);
  }, []);

  return <canvas ref={canvasRef} className="victory-confetti" aria-hidden="true" />;
}
