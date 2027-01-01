import type { Kit } from "./kit";

/**
 * Every sound in the game, in one synthwave style. Melodies stay on one scale
 * (C major pentatonic) and chords in its key, so any two sounds that overlap
 * still fit together.
 */

const C5 = 523.25;
/** Semitones above C for each step of the scale. */
const STEPS = [0, 2, 4, 7, 9];

/** Step 0 is C5, 5 is C6, -5 is C4. */
export function note(step: number): number {
  const octave = Math.floor(step / STEPS.length);
  return C5 * 2 ** (octave + STEPS[step - octave * STEPS.length] / 12);
}

/** A MIDI note number: 60 is middle C. */
const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

// Chords, lowest note first.
const F_MAJ9 = [53, 57, 60, 64, 67];
const G_SIX = [55, 59, 62, 64, 69];
const A_MIN7 = [57, 60, 64, 67, 71];
const A_MIN11 = [57, 60, 64, 67, 71, 74];
const D_MIN9 = [50, 57, 60, 64, 65];
const C_MAJ7 = [48, 55, 60, 64, 67, 71];
const C_WIDE = [48, 55, 60, 62, 64, 67, 71];

/** A tile flicked into place: a fingernail's click, then a tiny bright tick as it lands. Nothing low. */
function flick(k: Kit, at: number, gain: number, pitch = 1): void {
  k.noise({ at, dur: 0.012, gain: gain * 0.58, freq: 5200 * pitch, q: 0.9 });
  k.noise({ at: at + 0.016, dur: 0.02, gain: gain * 0.5, freq: 3300 * pitch, q: 2.4, room: 0.04 });
  k.synth({ at: at + 0.016, freq: 1450 * pitch, from: 1.5, glide: 0.008, wave: "triangle", dur: 0.03, gain: gain * 0.16, attack: 0.001 });
}

/** News in a moment: one short, dry note. */
function blip(k: Kit, at: number, step: number, gain: number): void {
  const freq = note(step);
  k.synth({ at, freq, wave: "square", dur: 0.075, hold: 0.02, gain, attack: 0.003, sweep: [freq * 5, freq * 1.5, 0.06], q: 1.5, room: 0.05 });
}

/** The lead: a fat saw whose filter snaps shut. */
function pluck(
  k: Kit,
  at: number,
  step: number,
  gain: number,
  { dur = 0.42, pan = 0, echo = 0.3 }: { dur?: number; pan?: number; echo?: number } = {},
): void {
  const freq = note(step);
  k.synth({
    at,
    freq,
    wave: "sawtooth",
    dur,
    gain: gain * 0.8,
    attack: 0.002,
    voices: 5,
    spread: 24,
    sweep: [Math.min(9000, freq * 9), freq * 1.2, 0.16],
    q: 4,
    room: 0.22,
    echo,
    pan,
  });
  k.synth({ at, freq: freq / 2, wave: "square", dur: 0.16, gain: gain * 0.2, attack: 0.002, sweep: [1800, 300, 0.1] });
}

/** Notes from alternating sides. */
function run(k: Kit, at: number, steps: number[], gap: number, gain: number, wide = 0.35, dur?: number): void {
  steps.forEach((step, i) => pluck(k, at + i * gap, step, gain, { pan: i % 2 ? wide : -wide, dur }));
}

function chord(k: Kit, at: number, notes: number[], gain: number, dur: number, hold = 0.1): void {
  notes.forEach((n, i) =>
    k.synth({
      at,
      freq: midi(n),
      wave: "sawtooth",
      dur,
      hold,
      gain: gain / 1.9,
      attack: 0.006,
      voices: 7,
      spread: 30,
      sweep: [6500, 900, dur * 0.8],
      q: 1.2,
      room: 0.3,
      duck: true,
      pan: i % 2 ? 0.25 : -0.25,
    }),
  );
}

/** A laser strike falling five octaves. */
function zap(k: Kit, at: number, gain: number): void {
  k.synth({
    at,
    freq: 70,
    from: 30,
    glide: 0.16,
    wave: "sawtooth",
    dur: 0.3,
    gain: gain * 0.4,
    voices: 5,
    spread: 35,
    sweep: [9000, 300, 0.24],
    q: 9,
    room: 0.2,
    echo: 0.3,
  });
  k.noise({ at, dur: 0.16, gain: gain * 0.28, freq: 6500, to: 1200, q: 1.5, room: 0.2 });
}

/** Confetti catching the light: tiny high bells, thinning and fading out by `end`. */
function shimmer(k: Kit, from: number, end: number, gain: number): void {
  const length = end - from;
  if (length <= 0) return;
  k.noise({ at: from, dur: length, gain: gain * 0.15, freq: 8500, filter: "highpass", room: 0.2 });
  for (let at = from; at < end - 0.35; ) {
    const left = 1 - (at - from) / length;
    const step = 10 + Math.floor(k.random() * 9);
    k.synth({ at, freq: note(step), dur: 0.3, gain: gain * left ** 1.2 * (0.5 + k.random() * 0.5), attack: 0.002, pan: k.random() * 1.6 - 0.8, room: 0.35, echo: 0.15 });
    at += (0.05 + 0.13 * (1 - left)) * (0.6 + k.random() * 0.8);
  }
}

/** `n`: points, tiles or a position, whatever the sound grows with. */
type Recipe = (k: Kit, n: number) => void;

interface Sound {
  /** Shown on the demo page. */
  about: string;
  group: "Tiles" | "Turns" | "Big moments" | "Zaps and messages";
  level: number;
  /** The demo page and the tests play it with these. */
  samples?: number[];
  make: Recipe;
}

const define = <K extends string>(sounds: Record<K, Sound>) => sounds;

export const SOUNDS = define({
  tilePick: {
    about: "Pick up a tile",
    group: "Tiles",
    level: 1.5,
    make: (k) => {
      const p = k.vary(0.04);
      k.noise({ dur: 0.012, gain: 0.16, freq: 4600 * p, q: 1.2 });
      k.synth({ freq: 1700 * p, from: 0.7, glide: 0.016, wave: "triangle", dur: 0.03, gain: 0.05, attack: 0.001 });
    },
  },
  tilePlace: {
    about: "Put a tile on the board",
    group: "Tiles",
    level: 0.8,
    samples: [0, 3, 6],
    // Each tile of the word lands a little higher than the last.
    make: (k, n) => flick(k, 0, 1, (1 + Math.min(n, 6) * 0.055) * k.vary(0.02)),
  },
  tileReturn: {
    about: "Take a tile back",
    group: "Tiles",
    level: 0.8,
    make: (k) => {
      k.noise({ dur: 0.06, gain: 0.08, freq: 3600, to: 1800, q: 1.6 });
      flick(k, 0.05, 0.6, 0.85);
    },
  },
  tileSlide: {
    about: "Reorder the rack",
    group: "Tiles",
    level: 0.85,
    make: (k) => {
      k.noise({ dur: 0.07, gain: 0.1, freq: 1400, to: 3200, q: 1.6 });
      flick(k, 0.05, 0.5, 1.12);
    },
  },
  tilesClear: {
    about: "Clear: every tile flies back",
    group: "Tiles",
    level: 0.75,
    samples: [4],
    // In step with the rack's animation: 55 ms apart.
    make: (k, n) => {
      k.noise({ dur: 0.24, gain: 0.1, freq: 700, to: 5200, q: 1.2, rise: true, room: 0.1 });
      for (let i = 0; i < Math.min(Math.max(n, 1), 7); i++) flick(k, 0.26 + i * 0.055, 0.55, 1.2 - i * 0.06);
    },
  },
  tilesShuffle: {
    about: "Shuffle the rack",
    group: "Tiles",
    level: 0.75,
    make: (k) => {
      for (let i = 0; i < 8; i++) flick(k, i * 0.045 * k.vary(0.2), 0.3 + k.random() * 0.25, 0.85 + k.random() * 0.6);
      k.noise({ dur: 0.36, gain: 0.06, freq: 900, to: 4200, q: 1.4 });
    },
  },
  tilesSwap: {
    about: "Swap: tiles into the bag and out",
    group: "Tiles",
    level: 0.8,
    make: (k) => {
      // Down into the bag, and back up with new ones.
      k.synth({ freq: 110, from: 6, glide: 0.24, wave: "sawtooth", dur: 0.3, gain: 0.16, voices: 3, spread: 20, sweep: [3800, 300, 0.24], q: 5, room: 0.1 });
      k.synth({ at: 0.26, freq: 660, from: 0.17, glide: 0.22, wave: "sawtooth", dur: 0.28, gain: 0.14, voices: 3, spread: 20, sweep: [400, 4200, 0.22], q: 5, room: 0.15 });
      for (let i = 0; i < 3; i++) flick(k, 0.48 + i * 0.07, 0.6, 1 + i * 0.12);
    },
  },
  blankPick: {
    about: "Choose a blank's letter",
    group: "Tiles",
    level: 0.8,
    make: (k) => {
      flick(k, 0, 0.9, 1.15);
      pluck(k, 0.03, 5, 0.16, { dur: 0.3 });
    },
  },

  wordPlayed: {
    about: "Play a word: more points, more notes",
    group: "Turns",
    level: 1,
    samples: [6, 18, 34, 60],
    make: (k, points) => {
      const notes = points >= 50 ? 6 : points >= 30 ? 5 : points >= 20 ? 4 : points >= 10 ? 3 : 2;
      const last = notes - 1;
      const steps = [-5, -3, -1, 0, 2, 3].slice(0, notes);
      if (notes >= 4) k.kick(0, notes === 6 ? 0.6 : 0.45);
      steps.forEach((step, i) =>
        pluck(k, i * 0.068, step, i === last ? 0.28 : 0.2, { dur: i === last ? 1 : 0.45, pan: i % 2 ? 0.3 : -0.3, echo: 0.2 }),
      );
      if (notes >= 5) chord(k, last * 0.068, [60, 64, 67, 71], notes === 6 ? 0.22 : 0.16, 0.8, 0.05);
      if (notes === 6) run(k, last * 0.068 + 0.09, [5, 7, 9], 0.07, 0.09, 0.5);
    },
  },
  wordOpponent: {
    about: "The computer's word",
    group: "Turns",
    level: 0.85,
    samples: [12, 34],
    make: (k, points) => {
      const steps = points >= 30 ? [-3, -1, 0] : [-3, -1];
      steps.forEach((step, i) => pluck(k, i * 0.1, step, 0.42, { echo: i === 0 ? 0.1 : 0.2 }));
    },
  },
  yourTurn: {
    about: "Your turn",
    group: "Turns",
    level: 1,
    make: (k) => {
      blip(k, 0, 1, 0.2);
      blip(k, 0.085, 4, 0.22);
    },
  },
  turnPassed: {
    about: "A pass",
    group: "Turns",
    level: 1,
    make: (k) => {
      pluck(k, 0, 0, 0.2, { dur: 0.25, echo: 0.1 });
      pluck(k, 0.12, -3, 0.24, { dur: 0.5, echo: 0.2 });
    },
  },
  hintAsked: {
    about: "Spend a turn on a hint",
    group: "Turns",
    level: 1,
    make: (k) => {
      [2, 4, 3].forEach((step, i) => pluck(k, i * 0.1, step, 0.17, { dur: i === 2 ? 0.6 : 0.22, pan: (i - 1) * 0.4 }));
    },
  },
  hintShown: {
    about: "A square lights up",
    group: "Turns",
    level: 1,
    make: (k) => {
      k.noise({ dur: 0.14, gain: 0.06, freq: 2000, to: 9000, rise: true, room: 0.3 });
      pluck(k, 0.12, 7, 0.14, { pan: -0.4, echo: 0.5 });
      pluck(k, 0.19, 10, 0.15, { pan: 0.4, echo: 0.5, dur: 0.8 });
    },
  },
  gameStart: {
    about: "A new game",
    group: "Turns",
    level: 0.65,
    make: (k) => {
      for (let i = 0; i < 4; i++) flick(k, i * 0.055, 0.5, 0.9 + i * 0.12);
      run(k, 0.22, [-5, -2, 0], 0.08, 0.2, 0.3);
      k.kick(0.46, 0.7);
      chord(k, 0.46, C_MAJ7, 0.22, 0.9, 0.12);
      pluck(k, 0.46, 3, 0.2, { dur: 0.9 });
    },
  },
  backToLobby: {
    about: "Back to the lobby",
    group: "Turns",
    level: 1,
    make: (k) => {
      k.noise({ dur: 0.01, gain: 0.3, freq: 4200, q: 1.1 });
      k.synth({ freq: 2100, from: 1.4, glide: 0.006, wave: "triangle", dur: 0.02, gain: 0.08, attack: 0.001 });
    },
  },

  zapSquare: {
    about: "Zap square",
    group: "Big moments",
    level: 1,
    // The bolt lands 180 ms in, with the ring and sparks.
    make: (k) => {
      k.noise({ dur: 0.18, gain: 0.22, freq: 700, to: 9000, rise: true, q: 1.2, room: 0.2 });
      zap(k, 0.18, 1);
      k.kick(0.18, 0.9);
      chord(k, 0.2, A_MIN7, 0.24, 1.1, 0.12);
      run(k, 0.34, [5, 7, 9, 10], 0.075, 0.1, 0.5);
    },
  },
  zapathon: {
    about: "Zapathon",
    group: "Big moments",
    level: 1,
    make: (k) => {
      // Seven tiles, seven notes, up to the strike.
      k.noise({ dur: 0.6, gain: 0.24, freq: 500, to: 11000, rise: true, q: 1, room: 0.25 });
      for (let i = 0; i < 7; i++) {
        pluck(k, i * 0.086, i - 5, 0.15 + i * 0.018, { echo: 0.12, pan: i % 2 ? 0.4 : -0.4, dur: 0.3 });
      }
      zap(k, 0.62, 1.1);
      k.kick(0.62, 1);
      chord(k, 0.63, F_MAJ9, 0.3, 0.5, 0.16);
      k.kick(1, 0.8);
      chord(k, 1, G_SIX, 0.3, 0.4, 0.12);
      k.kick(1.28, 0.95);
      chord(k, 1.28, C_WIDE, 0.32, 1.7, 0.3);
      run(k, 1.36, [7, 9, 10, 12], 0.075, 0.08, 0.6);
    },
  },
  bonusBitcoin: {
    about: "Bitcoin bonus word",
    group: "Big moments",
    level: 1,
    make: (k) => {
      // Coins, then two chords.
      [8, 10, 8, 11].forEach((step, i) =>
        pluck(k, [0, 0.07, 0.21, 0.28][i], step, 0.13, { pan: i % 2 ? 0.45 : -0.45, dur: 0.4 }),
      );
      k.kick(0.42, 0.85);
      chord(k, 0.42, D_MIN9, 0.27, 0.36, 0.1);
      k.kick(0.72, 0.85);
      chord(k, 0.72, C_MAJ7, 0.29, 1.3, 0.2);
    },
  },
  bonusNostr: {
    about: "Nostr bonus word",
    group: "Big moments",
    level: 1,
    make: (k) => {
      // A call, passed along from relay to relay.
      [-0.6, 0.6, 0].forEach((pan, i) => {
        const fade = 1 - i * 0.25;
        pluck(k, i * 0.15, 5, 0.2 * fade, { pan, echo: 0.45 });
        pluck(k, i * 0.15 + 0.06, 8, 0.18 * fade, { pan, echo: 0.45 });
      });
      k.kick(0.5, 0.6);
      chord(k, 0.5, A_MIN11, 0.28, 1.5, 0.3);
    },
  },
  victory: {
    about: "You win, with seconds of confetti",
    group: "Big moments",
    level: 1,
    samples: [0, 3, 8],
    make: (k, seconds) => {
      const chords: [at: number, notes: number[], dur: number][] = [
        [0, F_MAJ9, 0.34],
        [0.42, G_SIX, 0.3],
        [0.7, A_MIN7, 0.3],
        [1.12, C_WIDE, 2.2],
      ];
      chords.forEach(([at, notes, dur], i) => {
        k.kick(at, 0.9);
        chord(k, at, notes, 0.3, dur, i === 3 ? 0.5 : 0.12);
        k.synth({ at, freq: midi(notes[0] - 12), wave: "triangle", dur: Math.min(dur, 0.9), hold: 0.1, gain: 0.26 });
      });
      run(k, 0, [0, 2, 3, 2, 3, 4, 5, 4], 0.14, 0.15, 0.35, 0.35);
      pluck(k, 1.12, 7, 0.24, { pan: -0.35, dur: 1.4 });
      for (const at of [0.21, 0.63, 0.91]) {
        k.noise({ at, dur: 0.07, gain: 0.14, freq: 7500, filter: "highpass", room: 0.1 });
      }
      k.noise({ at: 1.12, dur: 1.2, gain: 0.13, freq: 6000, filter: "highpass", room: 0.4 });
      // After a short show it fades out over the end screen, once the chords are gone.
      if (seconds > 0) shimmer(k, 0.5, Math.max(seconds, 5), 0.2);
    },
  },
  gameLost: {
    about: "They win: over, not a punishment",
    group: "Big moments",
    level: 1,
    make: (k) => {
      // The tape slows down.
      [0, -1, -2].forEach((step, i) => pluck(k, i * 0.17, step, 0.22, { dur: 0.4, pan: (i - 1) * 0.3 }));
      k.kick(0.51, 0.5);
      chord(k, 0.51, F_MAJ9, 0.24, 1.6, 0.2);
      k.synth({ at: 0.51, freq: midi(41), from: 1.5, glide: 0.3, wave: "triangle", dur: 1, gain: 0.24 });
    },
  },
  gameTied: {
    about: "A tie",
    group: "Big moments",
    level: 1,
    make: (k) => {
      run(k, 0, [0, 3, 0, 3], 0.13, 0.2, 0.5, 0.35);
      k.kick(0.52, 0.5);
      chord(k, 0.52, G_SIX, 0.22, 1, 0.12);
    },
  },
  prizeTile: {
    about: "A new prize tile",
    group: "Big moments",
    level: 1,
    make: (k) => {
      flick(k, 0, 1, 0.85);
      run(k, 0.08, [0, 2, 3, 5], 0.085, 0.18, 0.4);
      k.kick(0.42, 0.5);
      chord(k, 0.42, C_MAJ7, 0.2, 1.3, 0.2);
      k.noise({ at: 0.42, dur: 0.9, gain: 0.06, freq: 7000, filter: "highpass", room: 0.4 });
    },
  },

  zapSent: {
    about: "You sent a zap",
    group: "Zaps and messages",
    level: 1.7,
    make: (k) => {
      zap(k, 0, 0.7);
      k.noise({ at: 0.06, dur: 0.24, gain: 0.12, freq: 900, to: 8000, rise: true, q: 1.4, room: 0.2 });
      pluck(k, 0.3, 5, 0.18, { dur: 0.6 });
    },
  },
  zapReceived: {
    about: "Someone zapped you",
    group: "Zaps and messages",
    level: 1,
    make: (k) => {
      // A spark, then the note.
      k.synth({ freq: 300, from: 12, glide: 0.06, wave: "sawtooth", dur: 0.08, gain: 0.14, sweep: [8000, 900, 0.07], q: 5 });
      blip(k, 0.08, 7, 0.2);
    },
  },
  message: {
    about: "A reply or mention",
    group: "Zaps and messages",
    level: 1,
    // Down, where "Your turn" goes up.
    make: (k) => {
      blip(k, 0, 5, 0.23);
      blip(k, 0.08, 3, 0.23);
    },
  },
  nudge: {
    about: "Nudge someone",
    group: "Zaps and messages",
    level: 1.2,
    make: (k) => {
      for (const at of [0, 0.13]) {
        k.synth({ at, freq: 105, from: 2.2, glide: 0.05, wave: "sawtooth", dur: 0.12, gain: 0.36, voices: 3, spread: 18, sweep: [1800, 260, 0.1], q: 4 });
        k.noise({ at, dur: 0.02, gain: 0.14, freq: 1800 });
      }
    },
  },
  problem: {
    about: "Something went wrong",
    group: "Zaps and messages",
    level: 1,
    make: (k) => {
      for (const [at, n] of [[0, 57], [0.13, 52]]) {
        k.synth({ at, freq: midi(n), wave: "square", dur: 0.22, gain: 0.2, voices: 3, spread: 16, sweep: [1500, 300, 0.18], q: 3, room: 0.08 });
      }
    },
  },
});

export type SoundName = keyof typeof SOUNDS;
