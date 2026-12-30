import { isStealth, subscribeTheme } from "../settings/theme";
import { isNewLook } from "../settings/newLook";
import { getSoundOn, subscribeSound } from "../settings/sound";
import { createDesk, createKit, type Desk } from "./kit";
import { SOUNDS, type SoundName } from "./library";

/** Silence for this long and the audio hardware is let go, to save battery. */
const REST_MS = 30_000;
/** A sound that would start later than this is dropped: the moment has passed. */
const LATE_MS = 250;
/** Two tabs that see the same news within this long: only one plays it. */
const SAME_NEWS_MS = 4_000;
/** A message that comes with a turn or a zap doesn't need its own sound. */
const CROWDED_MS = 1_500;

const NEWS_KEY = "wwz_sound_news";
const NEWS = new Set<SoundName>(["yourTurn", "zapReceived", "message"]);

let ctx: AudioContext | null = null;
let desk: Desk | null = null;
let restTimer: number | undefined;
let lastNewsAt = -Infinity;
/** The player has tapped since the page loaded. */
let allowed = false;

/** Part of 2.0: testers until release. Never in stealth mode or a hidden tab. */
function canPlay(): boolean {
  return (
    typeof document !== "undefined" &&
    !document.hidden &&
    isNewLook() &&
    getSoundOn() &&
    !isStealth()
  );
}

/** Get the speaker ready. Browsers allow it only after a tap or a key press. */
export function wakeSound(): void {
  if (!canPlay() || typeof AudioContext === "undefined") return;
  allowed = true;
  try {
    if (!ctx) {
      // iPhone: play alongside the player's music, and obey the silent switch.
      const session = (navigator as { audioSession?: { type: string } }).audioSession;
      if (session) session.type = "ambient";
      ctx = new AudioContext({ latencyHint: "interactive" });
      desk = createDesk(ctx);
    }
    if (ctx.state !== "running") void ctx.resume().catch(() => {});
    rest();
  } catch (err) {
    console.warn("[Sound] Not available:", err);
  }
}

function rest(): void {
  window.clearTimeout(restTimer);
  restTimer = window.setTimeout(() => void ctx?.suspend().catch(() => {}), REST_MS);
}

/** Stop at once, mid-sound included. The next tap starts afresh. */
function hush(): void {
  window.clearTimeout(restTimer);
  void ctx?.close().catch(() => {});
  ctx = null;
  desk = null;
}

/** Set once by the app: ready at the first tap; silent when hidden or switched off. */
export function listenForSound(): () => void {
  const gestures = ["pointerdown", "pointerup", "touchend", "keydown"] as const;
  const options = { capture: true, passive: true };
  const check = () => {
    if (!canPlay()) hush();
  };
  gestures.forEach((name) => window.addEventListener(name, wakeSound, options));
  document.addEventListener("visibilitychange", check);
  const stops = [subscribeSound(check), subscribeTheme(check)];
  return () => {
    gestures.forEach((name) => window.removeEventListener(name, wakeSound, options));
    document.removeEventListener("visibilitychange", check);
    stops.forEach((stop) => stop());
    hush();
  };
}

/** Whether this tab is the first to tell this news. */
function claimNews(name: SoundName): boolean {
  const now = Date.now();
  try {
    const [last, at] = (localStorage.getItem(NEWS_KEY) ?? "").split(" ");
    const since = now - Number(at);
    if (last === name && since >= 0 && since < SAME_NEWS_MS) return false;
    localStorage.setItem(NEWS_KEY, `${name} ${now}`);
  } catch {
    // Storage blocked: every tab plays it.
  }
  return true;
}

/**
 * Play a sound. `n` is what it grows with: points for a word, how many tiles
 * for a clear. Never throws, and does nothing when sound isn't allowed.
 */
export function playSound(name: SoundName, n = 0): void {
  if (!allowed || !canPlay()) return;
  // Back from a hidden tab: a turn or a zap can arrive before the next tap.
  if (!ctx) wakeSound();
  if (!ctx || !desk) return;
  const asked = performance.now();
  if (NEWS.has(name)) {
    if (name === "message" && asked - lastNewsAt < CROWDED_MS) return;
    if (!claimNews(name)) return;
    lastNewsAt = asked;
  }
  const board = desk;
  const audio = ctx;
  const start = () => {
    if (ctx !== audio || performance.now() - asked > LATE_MS || !canPlay()) return;
    try {
      const { make, level } = SOUNDS[name];
      make(createKit(board, audio.currentTime + 0.005, level), n);
      rest();
    } catch (err) {
      console.warn(`[Sound] ${name} didn't play:`, err);
    }
  };
  if (audio.state === "running") start();
  else audio.resume().then(start, () => {});
}
