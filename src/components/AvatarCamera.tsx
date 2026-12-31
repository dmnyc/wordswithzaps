import { useEffect, useRef, useState } from "react";

/** Takes one photo. The camera stops when this closes. */
export default function AvatarCamera({
  onPhoto,
  onCancel,
}: {
  onPhoto: (photo: Blob) => void;
  onCancel: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let closed = false;
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera support");
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        });
        // Closed while the browser was asking for permission.
        if (closed || !video.current) return stream.getTracks().forEach((t) => t.stop());
        video.current.srcObject = stream;
        await video.current.play().catch(() => {});
      } catch (err) {
        if (closed) return;
        const name = err instanceof DOMException ? err.name : "";
        setError(
          name === "NotAllowedError"
            ? "Camera access is blocked. Allow it in your browser, or upload a photo."
            : name === "NotFoundError"
              ? "No camera found. Upload a photo instead."
              : "Couldn't start the camera. Upload a photo instead.",
        );
      }
    })();
    return () => {
      closed = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const take = () => {
    const from = video.current;
    if (!from?.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = from.videoWidth;
    canvas.height = from.videoHeight;
    canvas.getContext("2d")?.drawImage(from, 0, 0);
    canvas.toBlob(
      (photo) => (photo ? onPhoto(photo) : setError("Couldn't take the photo. Upload one instead.")),
      "image/jpeg",
      0.92,
    );
  };

  return (
    <div className="avatar-crop">
      {error ? (
        <p className="avatar-error" role="alert">
          {error}
        </p>
      ) : (
        <div className="avatar-crop-view">
          <video
            ref={video}
            className="avatar-video"
            playsInline
            muted
            autoPlay
            onLoadedData={() => setReady(true)}
          />
        </div>
      )}
      <div className="login-btn-row">
        <button type="button" className="login-btn-secondary" onClick={onCancel}>
          Cancel
        </button>
        {!error && (
          <button type="button" className="login-btn" onClick={take} disabled={!ready}>
            Take photo
          </button>
        )}
      </div>
    </div>
  );
}
