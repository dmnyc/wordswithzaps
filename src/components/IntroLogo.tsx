import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import BrandArt, { useBrandArtSrc } from "./BrandArt";
import {
  finishIntro,
  getIntroState,
  startIntro,
  subscribeToIntro,
} from "../stores/introLogoStore";
import { JUMBLES, SHUFFLE_MS, TILES, tileKeyframes, tileStyle } from "../utils/logoShuffle";
import "./IntroLogo.css";

/** Longest the drawing may take to load before the plain logo is shown. */
const LOAD_LIMIT_MS = 1000;

/** The sign-in logo. Once a day its tiles shuffle around, then land in order. */
export function IntroLogo({ className = "" }: { className?: string }) {
  const intro = useSyncExternalStore(subscribeToIntro, getIntroState);
  const src = useBrandArtSrc("wwz_logo_stack");
  // The gold look can switch on partway through, so the tiles change once it has loaded.
  const [tileSrc, setTileSrc] = useState(src);
  const tilesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (intro === "done") return;
    let live = true;
    const art = new Image();
    art.src = src;
    art.decode().then(
      () => {
        if (!live) return;
        setTileSrc(src);
        startIntro();
      },
      () => live && finishIntro(),
    );
    return () => {
      live = false;
    };
  }, [intro, src]);

  useEffect(() => {
    if (intro !== "waiting") return;
    const limit = window.setTimeout(finishIntro, LOAD_LIMIT_MS);
    return () => window.clearTimeout(limit);
  }, [intro]);

  useLayoutEffect(() => {
    const tiles = tilesRef.current;
    if (intro !== "playing" || !tiles) return;
    const first = Math.floor(Math.random() * JUMBLES.length);
    const animations = TILES.map((tile, i) =>
      (tiles.children[i] as HTMLElement).animate(tileKeyframes(tile, first), {
        duration: SHUFFLE_MS,
        fill: "both",
      }),
    );
    // A timer, since a hidden tab may never report the end of an animation.
    const end = window.setTimeout(finishIntro, SHUFFLE_MS + 50);
    window.addEventListener("pointerdown", finishIntro);
    window.addEventListener("keydown", finishIntro);
    return () => {
      window.clearTimeout(end);
      window.removeEventListener("pointerdown", finishIntro);
      window.removeEventListener("keydown", finishIntro);
      animations.forEach((animation) => animation.cancel());
    };
  }, [intro]);

  return (
    <div className={`intro-logo ${className}`}>
      <BrandArt
        name="wwz_logo_stack"
        alt="Words With Zaps"
        className={intro === "done" ? undefined : "hidden"}
      />
      {intro === "playing" && (
        <div ref={tilesRef} aria-hidden="true">
          {TILES.map((tile) => (
            <div
              key={tile}
              className="intro-logo-tile"
              style={{ ...tileStyle(tile), backgroundImage: `url(${tileSrc})` }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default IntroLogo;
