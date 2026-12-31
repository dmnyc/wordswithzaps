import { useEffect, useMemo, useRef, useState } from "react";
import { TbCamera, TbMoodHappy, TbPhoto } from "react-icons/tb";
import { previewOf, type Avatar } from "../avatar/avatar";
import { TILE_STYLES, TILE_STYLE_IDS, tileAvatarDataUrl } from "../avatar/styles";
import { canvasReadbackWorks } from "../utils/canvasReadback";
import AvatarCamera from "./AvatarCamera";
import AvatarCropper from "./AvatarCropper";
import { GifPanel } from "./GifPicker";
import "./AvatarPicker.css";

const GIF_IDEAS = ["cat", "dog", "dance", "cool", "space", "pixel"];

/** Choose a profile picture: a letter tile, a photo, or a GIF. */
export default function AvatarPicker({
  name,
  value,
  onChange,
  onEditing,
}: {
  /** Its first letter goes on the tiles. */
  name: string;
  value: Avatar;
  onChange: (avatar: Avatar) => void;
  /** True while the camera, crop or GIF view is open and needs the room. */
  onEditing?: (editing: boolean) => void;
}) {
  const [view, setView] = useState<"styles" | "camera" | "crop" | "gifs">("styles");
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const tiles = useMemo(
    () => TILE_STYLE_IDS.map((style) => ({ style, src: tileAvatarDataUrl(style, name) })),
    [name],
  );
  const canEdit = useMemo(() => canvasReadbackWorks(), []);

  const editing = view !== "styles";
  useEffect(() => {
    onEditing?.(editing);
  }, [editing, onEditing]);

  const back = () => {
    setPhoto(null);
    setView("styles");
  };
  const crop = (picked: Blob) => {
    setPhoto(picked);
    setView("crop");
  };
  const open = (next: "camera" | "photo") => {
    if (!canEdit) return setError("Your browser's privacy settings block editing photos.");
    setError(null);
    if (next === "camera") setView("camera");
    else file.current?.click();
  };

  if (view === "camera") return <AvatarCamera onPhoto={crop} onCancel={back} />;
  if (view === "crop" && photo) {
    return (
      <AvatarCropper
        photo={photo}
        onCancel={back}
        onDone={(dataUrl) => {
          onChange({ kind: "photo", dataUrl });
          back();
        }}
      />
    );
  }
  if (view === "gifs") {
    return (
      <div className="avatar-gifs">
        <GifPanel
          words={GIF_IDEAS}
          onlyWords
          onClose={back}
          onPick={(gif) => {
            onChange({ kind: "gif", url: gif.small ?? gif.url });
            back();
          }}
        />
      </div>
    );
  }

  return (
    <div className="avatar-picker">
      <img className="avatar-picker-preview" src={previewOf(value, name)} alt="Your picture" />
      <div className="avatar-tiles" role="group" aria-label="Tile styles">
        {tiles.map(({ style, src }) => (
          <button
            key={style}
            type="button"
            className="avatar-tile"
            aria-label={TILE_STYLES[style].label}
            aria-pressed={value.kind === "tile" && value.style === style}
            onClick={() => onChange({ kind: "tile", style })}
          >
            <img src={src} alt="" />
          </button>
        ))}
      </div>
      <div className="avatar-sources">
        <button type="button" onClick={() => open("camera")}>
          <TbCamera aria-hidden="true" />
          Camera
        </button>
        <button type="button" onClick={() => open("photo")}>
          <TbPhoto aria-hidden="true" />
          Photo
        </button>
        <button type="button" onClick={() => setView("gifs")}>
          <TbMoodHappy aria-hidden="true" />
          GIF
        </button>
      </div>
      <input
        ref={file}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = "";
          if (picked) crop(picked);
        }}
      />
      {error && (
        <p className="avatar-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
