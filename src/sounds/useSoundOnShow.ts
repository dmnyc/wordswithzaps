import { useEffect, useRef } from "react";
import { playSound } from "./player";
import type { SoundName } from "./library";

/** Play a sound once each time `name` goes from nothing to a sound. */
export function useSoundOnShow(name: SoundName | null, n = 0): void {
  const played = useRef<SoundName | null>(null);
  useEffect(() => {
    if (name && played.current === null) playSound(name, n);
    played.current = name;
  }, [name, n]);
}
