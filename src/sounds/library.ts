import type { Kit } from "./kit";

/**
 * Every sound in the game. All the notes come from one scale (C major
 * pentatonic), so any two sounds that overlap still fit together.
 */

const C5 = 523.25;
/** Semitones above C for each step of the scale. */
const STEPS = [0, 2, 4, 7, 9];

/** Step 0 is C5, 5 is C6, -5 is C4. */
export function note(step: number): number {
  const octave = Math.floor(step / STEPS.length);
  return C5 * 2 ** (octave + STEPS[step - octave * STEPS.length] / 12);
}

/** A tile touching the board: a hard click, a ring that dies at once, a little weight. */
function clack(k: Kit, at: number, gain: number, pitch = 1): void {
  const p = pitch * k.vary(0.05);
  k.noise({ at, dur: 0.018, gain: gain * 0.9, freq: 3400 * p, q: 0.8 });
  k.tone({ at, freq: 1240 * p, dur: 0.05, gain: gain * 0.5, attack: 0.001 });
  k.tone({ at, freq: 2310 * p, dur: 0.03, gain: gain * 0.28, attack: 0.001 });
  k.tone({ at, freq: 230 * p, to: 150 * p, dur: 0.07, gain: gain * 0.7, attack: 0.001 });
}

/** One wooden bar, struck. */
function mallet(k: Kit, at: number, step: number, gain: number, dur = 0.34, echo = 0.12): void {
  const freq = note(step);
  k.tone({ at, freq, dur, gain, attack: 0.002, echo });
  k.tone({ at, freq: freq * 4, dur: dur * 0.22, gain: gain * 0.22, attack: 0.001 });
  k.noise({ at, dur: 0.01, gain: gain * 0.25, freq: 2600 });
}

/** A small bell: the odd overtones are what make it metal. */
function bell(k: Kit, at: number, step: number, gain: number, dur = 0.9, echo = 0.3): void {
  const freq = note(step);
  k.tone({ at, freq, dur, gain, attack: 0.002, echo });
  k.tone({ at, freq: freq * 2.76, dur: dur * 0.45, gain: gain * 0.3, attack: 0.001, echo });
  // Too high to hear past this, only harsh.
  if (freq * 5.4 < 12_000) k.tone({ at, freq: freq * 5.4, dur: dur * 0.2, gain: gain * 0.12, attack: 0.001 });
}

/** A horn section's worth of one note. */
function brass(k: Kit, at: number, step: number, gain: number, dur: number, hold: number): void {
  for (const detune of [0.997, 1, 1.004]) {
    k.tone({
      at,
      freq: note(step) * detune,
      type: "sawtooth",
      dur,
      hold,
      gain: gain / 3,
      attack: 0.018,
      lowpass: 2600,
      echo: 0.25,
    });
  }
}

/** Electricity: a strike falling in pitch, with sparks around it. */
function bolt(k: Kit, at: number, gain: number, dur = 0.32): void {
  k.tone({ at, freq: 2400, to: 90, type: "sawtooth", dur: dur * 0.6, gain: gain * 0.4, lowpass: 5200, echo: 0.15 });
  k.tone({ at, freq: 1500, to: 60, type: "square", dur: dur * 0.45, gain: gain * 0.16, lowpass: 3800 });
  k.noise({ at, dur, gain: gain * 0.75, filter: "highpass", freq: 2600, crackle: true, echo: 0.2 });
}

function sparkle(k: Kit, at: number, from: number, count: number, gain: number, gap = 0.055): void {
  for (let i = 0; i < count; i++) {
    bell(k, at + i * gap * k.vary(0.15), from + i, gain * (1 - i / (count * 2)), 0.5, 0.45);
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
    level: 2,
    make: (k) => {
      const p = k.vary(0.04);
      k.noise({ dur: 0.012, gain: 0.16, freq: 4200 * p });
      k.tone({ freq: 1560 * p, to: 1900 * p, dur: 0.035, gain: 0.14, attack: 0.001 });
    },
  },
  tilePlace: {
    about: "Put a tile on the board",
    group: "Tiles",
    level: 1.4,
    samples: [0, 3, 6],
    // Each tile of the word lands a little higher than the last.
    make: (k, n) => clack(k, 0, 0.42, 1 + Math.min(n, 6) * 0.035),
  },
  tileReturn: {
    about: "Take a tile back",
    group: "Tiles",
    level: 1.2,
    make: (k) => {
      k.noise({ dur: 0.05, gain: 0.08, freq: 1500, to: 700, q: 1.4 });
      clack(k, 0.045, 0.26, 0.82);
    },
  },
  tileSlide: {
    about: "Reorder the rack",
    group: "Tiles",
    level: 1.2,
    make: (k) => {
      k.noise({ dur: 0.06, gain: 0.09, freq: 2100, to: 1300, q: 1.2 });
      clack(k, 0.05, 0.22, 1.1);
    },
  },
  tilesClear: {
    about: "Clear: every tile flies back",
    group: "Tiles",
    level: 1,
    samples: [4],
    // In step with the rack's animation: 55 ms apart.
    make: (k, n) => {
      k.noise({ dur: 0.3, gain: 0.07, freq: 900, to: 2200, attack: 0.08, q: 0.8 });
      for (let i = 0; i < Math.min(Math.max(n, 1), 7); i++) {
        clack(k, 0.26 + i * 0.055, 0.26, 0.95 - i * 0.03);
      }
    },
  },
  tilesShuffle: {
    about: "Shuffle the rack",
    group: "Tiles",
    level: 1,
    make: (k) => {
      for (let i = 0; i < 9; i++) {
        clack(k, i * 0.042 * k.vary(0.25), 0.12 + k.random() * 0.13, 0.85 + k.random() * 0.5);
      }
    },
  },
  tilesSwap: {
    about: "Swap: tiles into the bag and out",
    group: "Tiles",
    level: 1,
    make: (k) => {
      k.noise({ dur: 0.36, gain: 0.2, freq: 700, to: 1500, attack: 0.1, q: 0.7 });
      for (let i = 0; i < 7; i++) clack(k, 0.08 + i * 0.045 * k.vary(0.3), 0.13, 0.6 + k.random() * 0.3);
      clack(k, 0.5, 0.3, 1);
      clack(k, 0.58, 0.3, 1.08);
    },
  },
  blankPick: {
    about: "Choose a blank's letter",
    group: "Tiles",
    level: 1,
    make: (k) => {
      clack(k, 0, 0.4, 1.1);
      bell(k, 0.04, 9, 0.1, 0.35);
    },
  },

  wordPlayed: {
    about: "Play a word: more points, more notes",
    group: "Turns",
    level: 1,
    samples: [6, 18, 34, 60],
    make: (k, points) => {
      const notes = points >= 50 ? 6 : points >= 30 ? 5 : points >= 20 ? 4 : points >= 10 ? 3 : 2;
      for (let i = 0; i < notes; i++) {
        const last = i === notes - 1;
        mallet(k, i * 0.075, i, 0.3, last ? 0.55 : 0.28, last ? 0.25 : 0.1);
      }
      if (points >= 50) sparkle(k, notes * 0.075, 7, 4, 0.08);
    },
  },
  wordOpponent: {
    about: "The computer's word",
    group: "Turns",
    level: 1,
    samples: [12, 34],
    make: (k, points) => {
      const notes = points >= 30 ? 3 : 2;
      for (let i = 0; i < notes; i++) mallet(k, i * 0.09, i - 4, 0.3, 0.32);
    },
  },
  yourTurn: {
    about: "Your turn",
    group: "Turns",
    level: 1,
    make: (k) => {
      bell(k, 0, 3, 0.2, 0.55);
      bell(k, 0.15, 5, 0.22, 0.9);
    },
  },
  turnPassed: {
    about: "A pass",
    group: "Turns",
    level: 1,
    make: (k) => {
      mallet(k, 0, 0, 0.2, 0.24);
      mallet(k, 0.11, -2, 0.2, 0.34);
    },
  },
  hintAsked: {
    about: "Spend a turn on a hint",
    group: "Turns",
    level: 1,
    make: (k) => {
      mallet(k, 0, 2, 0.18, 0.2);
      mallet(k, 0.1, 4, 0.18, 0.2);
      mallet(k, 0.2, 3, 0.18, 0.4);
    },
  },
  hintShown: {
    about: "A square lights up",
    group: "Turns",
    level: 1,
    make: (k) => {
      k.noise({ dur: 0.02, gain: 0.1, freq: 5000 });
      bell(k, 0.02, 7, 0.15, 0.7, 0.5);
      bell(k, 0.09, 10, 0.12, 1, 0.5);
    },
  },
  gameStart: {
    about: "A new game",
    group: "Turns",
    level: 1,
    make: (k) => {
      for (let i = 0; i < 4; i++) clack(k, i * 0.05, 0.2, 0.9 + i * 0.08);
      mallet(k, 0.24, 0, 0.24);
      mallet(k, 0.33, 3, 0.24);
      mallet(k, 0.42, 5, 0.26, 0.6, 0.25);
    },
  },

  zapSquare: {
    about: "Zap square",
    group: "Big moments",
    level: 1,
    // The bolt lands 180 ms in, with the ring and sparks.
    make: (k) => {
      k.noise({ dur: 0.18, gain: 0.14, freq: 600, to: 5000, attack: 0.15, q: 1.5 });
      bolt(k, 0.17, 0.5, 0.45);
      k.tone({ at: 0.17, freq: 130, to: 42, dur: 0.4, gain: 0.5, attack: 0.002 });
      sparkle(k, 0.42, 5, 5, 0.13);
    },
  },
  zapathon: {
    about: "Zapathon",
    group: "Big moments",
    level: 1,
    make: (k) => {
      bolt(k, 0, 0.42, 0.35);
      k.tone({ freq: 140, to: 40, dur: 0.5, gain: 0.5, attack: 0.002 });
      // Seven tiles, seven notes.
      for (let i = 0; i < 7; i++) mallet(k, 0.16 + i * 0.085, i, 0.26, 0.3, 0.2);
      const hit = 0.16 + 7 * 0.085;
      for (const step of [0, 3, 5, 7]) brass(k, hit, step, 0.22, 1, 0.3);
      bolt(k, hit, 0.3, 0.5);
      sparkle(k, hit + 0.12, 7, 6, 0.09, 0.07);
    },
  },
  bonusBitcoin: {
    about: "Bitcoin bonus word",
    group: "Big moments",
    level: 1,
    make: (k) => {
      // Coins, then a warm chord.
      for (let i = 0; i < 4; i++) {
        bell(k, i * 0.09, 8 + (i % 2) * 2, 0.16, 0.35, 0.3);
        k.noise({ at: i * 0.09, dur: 0.012, gain: 0.1, freq: 6000 });
      }
      for (const step of [-5, 0, 2, 3]) brass(k, 0.38, step, 0.2, 1, 0.22);
      bell(k, 0.4, 10, 0.14, 1.2, 0.5);
    },
  },
  bonusNostr: {
    about: "Nostr bonus word",
    group: "Big moments",
    level: 1,
    make: (k) => {
      // A call, passed along from relay to relay.
      for (let i = 0; i < 3; i++) {
        const at = i * 0.17;
        const gain = 0.2 * (1 - i * 0.25);
        k.tone({ at, freq: note(5), dur: 0.1, gain, type: "triangle", echo: 0.5 });
        k.tone({ at: at + 0.07, freq: note(8), dur: 0.18, gain, type: "triangle", echo: 0.5 });
      }
      for (const step of [-1, 2, 4, 7]) {
        k.tone({ at: 0.5, freq: note(step), dur: 1.1, gain: 0.11, attack: 0.07, hold: 0.15, type: "triangle", echo: 0.4 });
      }
      bell(k, 0.55, 12, 0.08, 1, 0.6);
    },
  },
  victory: {
    about: "You win",
    group: "Big moments",
    level: 1,
    make: (k) => {
      const tune: [at: number, step: number, dur: number, hold: number][] = [
        [0, 0, 0.16, 0.05],
        [0.14, 0, 0.16, 0.05],
        [0.28, 0, 0.16, 0.05],
        [0.42, 3, 0.42, 0.18],
        [0.78, 2, 0.24, 0.08],
        [0.98, 3, 0.24, 0.08],
        [1.18, 5, 1.5, 0.6],
      ];
      for (const [at, step, dur, hold] of tune) {
        brass(k, at, step, 0.32, dur, hold);
        brass(k, at, step - 5, 0.2, dur, hold);
      }
      for (const step of [2, 3]) brass(k, 1.18, step, 0.2, 1.5, 0.6);
      for (const at of [0, 0.42, 1.18]) k.tone({ at, freq: 120, to: 45, dur: 0.35, gain: 0.45, attack: 0.002 });
      k.noise({ at: 1.18, dur: 0.9, gain: 0.1, filter: "highpass", freq: 6000, echo: 0.3 });
      sparkle(k, 1.35, 5, 8, 0.1, 0.09);
    },
  },
  gameLost: {
    about: "They win: over, not a punishment",
    group: "Big moments",
    level: 1,
    make: (k) => {
      [3, 2, 1, -1].forEach((step, i) => mallet(k, i * 0.17, step, 0.24, i === 3 ? 0.9 : 0.34, 0.3));
      k.tone({ at: 0.51, freq: note(-6), dur: 1, gain: 0.16, attack: 0.03, echo: 0.3 });
    },
  },
  gameTied: {
    about: "A tie",
    group: "Big moments",
    level: 1,
    make: (k) => {
      [0, 3, 0, 3].forEach((step, i) => mallet(k, i * 0.14, step, 0.24, i === 3 ? 0.7 : 0.26, 0.25));
    },
  },
  prizeTile: {
    about: "A new prize tile",
    group: "Big moments",
    level: 1,
    make: (k) => {
      clack(k, 0, 0.36, 0.8);
      [2, 4, 5, 7].forEach((step, i) => bell(k, 0.08 + i * 0.1, step, 0.17, i === 3 ? 1.3 : 0.5, 0.45));
      k.noise({ at: 0.38, dur: 0.5, gain: 0.04, filter: "highpass", freq: 7000, attack: 0.1, echo: 0.4 });
    },
  },

  zapSent: {
    about: "You sent a zap",
    group: "Zaps and messages",
    level: 2,
    make: (k) => {
      bolt(k, 0, 0.36, 0.26);
      k.noise({ at: 0.06, dur: 0.32, gain: 0.12, freq: 900, to: 5200, attack: 0.05, q: 1.6, echo: 0.2 });
      bell(k, 0.24, 8, 0.12, 0.5);
    },
  },
  zapReceived: {
    about: "Someone zapped you",
    group: "Zaps and messages",
    level: 1,
    make: (k) => {
      bolt(k, 0, 0.26, 0.2);
      bell(k, 0.12, 5, 0.18, 0.4);
      bell(k, 0.21, 7, 0.18, 0.4);
      bell(k, 0.3, 10, 0.2, 1);
    },
  },
  message: {
    about: "A reply or mention",
    group: "Zaps and messages",
    level: 1,
    make: (k) => {
      mallet(k, 0, 4, 0.2, 0.2, 0.2);
      mallet(k, 0.09, 7, 0.2, 0.4, 0.3);
    },
  },
  nudge: {
    about: "Nudge someone",
    group: "Zaps and messages",
    level: 1,
    make: (k) => {
      for (const at of [0, 0.13]) {
        k.tone({ at, freq: 210, to: 140, dur: 0.09, gain: 0.5, attack: 0.002 });
        k.noise({ at, dur: 0.02, gain: 0.2, freq: 1100 });
      }
    },
  },
  problem: {
    about: "Something went wrong",
    group: "Zaps and messages",
    level: 1,
    make: (k) => {
      k.tone({ freq: note(-4), dur: 0.14, gain: 0.26, type: "triangle", lowpass: 1600 });
      k.tone({ at: 0.13, freq: note(-6), dur: 0.26, gain: 0.26, type: "triangle", lowpass: 1600 });
    },
  },
});

export type SoundName = keyof typeof SOUNDS;
