import { useEffect } from "react";
import { setNewLook } from "../settings/newLook";
import { setSoundOn, useSoundOn } from "../settings/sound";
import { SOUNDS, type SoundName } from "../sounds/library";
import { listenForSound, playSound } from "../sounds/player";

const names = Object.keys(SOUNDS) as SoundName[];
const groups = [...new Set(names.map((name) => SOUNDS[name].group))];

/** Every sound in the game, to try one by one. */
export default function SoundsDemo() {
  const on = useSoundOn();
  useEffect(() => {
    setNewLook(true);
    return listenForSound();
  }, []);
  return (
    <div style={{ minHeight: "100vh", background: "#111", color: "#eee", padding: 16 }}>
      <div style={{ maxWidth: 480, margin: "0 auto" }}>
        <label style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <input type="checkbox" checked={on} onChange={(e) => setSoundOn(e.target.checked)} />
          Sound
        </label>
        {groups.map((group) => (
          <section key={group}>
            <h2 style={{ fontSize: 18, margin: "24px 0 8px" }}>{group}</h2>
            {names
              .filter((name) => SOUNDS[name].group === group)
              .flatMap((name) =>
                (SOUNDS[name].samples ?? [0]).map((n, _, all) => (
                  <button
                    key={`${name}-${n}`}
                    type="button"
                    data-sound={name}
                    onClick={() => playSound(name, n)}
                    style={{
                      display: "block",
                      width: "100%",
                      minHeight: 44,
                      margin: "0 0 6px",
                      padding: "0 14px",
                      textAlign: "left",
                      color: "inherit",
                      background: "#222",
                      border: "1px solid #333",
                      borderRadius: 8,
                      cursor: "pointer",
                    }}
                  >
                    {SOUNDS[name].about}
                    {all.length > 1 && ` (${n})`}
                  </button>
                )),
              )}
          </section>
        ))}
      </div>
    </div>
  );
}
