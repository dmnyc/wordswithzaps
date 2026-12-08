import { useEffect, useRef, useState } from "react";
import { createQrReader, extractSecretFromText } from "../utils/keyScan";
import "./KeyScanner.css";

interface KeyScannerProps {
  /** Called once with the nsec or ncryptsec read from the code. */
  onFound: (key: string) => void;
  onCancel: () => void;
}

/** How often to try reading a frame, so slower devices keep up. */
const READ_INTERVAL_MS = 120;

/**
 * Camera view that reads the QR code on a backup sheet. The camera stops as
 * soon as a key is found, or when this unmounts.
 */
export function KeyScanner({ onFound, onCancel }: KeyScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onFoundRef = useRef(onFound);
  onFoundRef.current = onFound;
  const [status, setStatus] = useState("Starting the camera…");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    let busy = false;
    let lastRead = 0;

    const stop = () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    };

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setFailed(true);
        setStatus("This browser can't use the camera. Use Choose file instead.");
        return;
      }
      try {
        // facingMode is a preference, so a laptop's front camera still works.
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: "environment",
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
          audio: false,
        });
      } catch (err) {
        const name = err instanceof DOMException ? err.name : "";
        setFailed(true);
        setStatus(
          name === "NotAllowedError"
            ? "Camera access was blocked. Allow it in your browser settings, or use Choose file instead."
            : name === "NotFoundError"
              ? "No camera found. Use Choose file instead."
              : "Couldn't start the camera. Use Choose file instead.",
        );
        return;
      }
      // Canceled while the permission prompt was open.
      if (stopped) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play().catch(() => {});

      const read = await createQrReader();
      if (stopped) return;
      setStatus("Point the camera at the QR code on your backup sheet.");

      const tick = async (now: number) => {
        if (stopped) return;
        if (!busy && now - lastRead >= READ_INTERVAL_MS) {
          busy = true;
          lastRead = now;
          try {
            const value = await read(video, video.videoWidth, video.videoHeight);
            if (value && !stopped) {
              const key = extractSecretFromText(value);
              if (key) {
                stop();
                onFoundRef.current(key);
                return;
              }
              setStatus("That QR code isn't a secret key. Use the one on your backup sheet.");
            }
          } catch {
            // A frame that can't be read yet is normal; keep going.
          }
          busy = false;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    })();

    return stop;
  }, []);

  return (
    <div className="key-scanner">
      {!failed && (
        <div className="key-scanner-frame">
          <video
            ref={videoRef}
            className="key-scanner-video"
            playsInline
            muted
            autoPlay
          />
          <div className="key-scanner-target" aria-hidden="true" />
        </div>
      )}
      <p
        className={`key-scanner-status${failed ? " error" : ""}`}
        role="status"
      >
        {status}
      </p>
      <button type="button" className="login-btn-secondary key-scanner-cancel" onClick={onCancel}>
        {failed ? "Close" : "Cancel"}
      </button>
    </div>
  );
}

export default KeyScanner;
