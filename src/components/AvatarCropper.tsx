import { useEffect, useRef, useState } from "react";
import { centered, cropToDataUrl, dragged, keepInside, MAX_ZOOM, sideOf, type Crop } from "../avatar/crop";

/** Drag and zoom a photo inside the circle it will be shown in. */
export default function AvatarCropper({
  photo,
  onDone,
  onCancel,
}: {
  photo: Blob;
  onDone: (dataUrl: string) => void;
  onCancel: () => void;
}) {
  const [src, setSrc] = useState<string>();
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [crop, setCrop] = useState<Crop>({ cx: 0, cy: 0, zoom: 1 });
  const [error, setError] = useState<string | null>(null);
  const image = useRef<HTMLImageElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const fingers = useRef(new Map<number, { x: number; y: number }>());

  useEffect(() => {
    const url = URL.createObjectURL(photo);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const spread = () => {
    const [a, b] = [...fingers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  const move = (e: React.PointerEvent) => {
    const from = fingers.current.get(e.pointerId);
    if (!from || !size || !view.current) return;
    const width = view.current.clientWidth;
    const count = fingers.current.size;
    const before = spread();
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = spread();
    setCrop((now) => {
      const zoomed = before && after ? { ...now, zoom: now.zoom * (after / before) } : now;
      // Two fingers each move the photo by half.
      return dragged(
        keepInside(zoomed, size),
        (e.clientX - from.x) / count,
        (e.clientY - from.y) / count,
        width,
        size,
      );
    });
  };
  const lift = (e: React.PointerEvent) => fingers.current.delete(e.pointerId);

  const side = size ? sideOf(crop, size) : 1;
  const percent = (n: number) => `${(n / side) * 100}%`;

  return (
    <div className="avatar-crop">
      <div
        ref={view}
        className="avatar-crop-view"
        role="group"
        aria-label="Drag to move the photo"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }}
        onPointerMove={move}
        onPointerUp={lift}
        onPointerCancel={lift}
      >
        {src && (
          <img
            ref={image}
            src={src}
            alt=""
            draggable={false}
            onLoad={(e) => {
              const loaded = { width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight };
              setSize(loaded);
              setCrop(centered(loaded));
            }}
            onError={() => setError("This browser can't open that photo. Try a JPEG or PNG.")}
            style={
              size
                ? {
                    width: percent(size.width),
                    height: percent(size.height),
                    left: percent(side / 2 - crop.cx),
                    top: percent(side / 2 - crop.cy),
                  }
                : { opacity: 0 }
            }
          />
        )}
      </div>
      {error ? (
        <p className="avatar-error" role="alert">
          {error}
        </p>
      ) : (
        <input
          type="range"
          className="avatar-zoom"
          aria-label="Zoom"
          min={1}
          max={MAX_ZOOM}
          step={0.01}
          value={crop.zoom}
          disabled={!size}
          onChange={(e) => {
            const zoom = Number(e.target.value);
            if (size) setCrop((now) => keepInside({ ...now, zoom }, size));
          }}
        />
      )}
      <div className="login-btn-row">
        <button type="button" className="login-btn-secondary" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="login-btn"
          disabled={!size || Boolean(error)}
          onClick={() => {
            try {
              onDone(cropToDataUrl(image.current!, crop));
            } catch {
              setError("This browser can't edit pictures.");
            }
          }}
        >
          Use photo
        </button>
      </div>
    </div>
  );
}
