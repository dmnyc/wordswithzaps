/**
 * The few building blocks every sound is made from: tones and noise, shaped
 * and mixed as they play. Nothing is recorded or downloaded.
 */

/** Longest echo after a sound, in seconds. */
export const ECHO_S = 1.1;

export interface Tone {
  /** Seconds from the start of the sound. */
  at?: number;
  freq: number;
  /** Slide to this pitch by the end. */
  to?: number;
  type?: OscillatorType;
  dur: number;
  gain: number;
  attack?: number;
  /** Stay at full level this long before fading. */
  hold?: number;
  lowpass?: number;
  /** How much goes to the echo, 0 to 1. */
  echo?: number;
}

export interface Noise {
  at?: number;
  dur: number;
  gain: number;
  attack?: number;
  filter?: BiquadFilterType;
  freq?: number;
  to?: number;
  q?: number;
  echo?: number;
  /** Cut in and out at random, like a spark. */
  crackle?: boolean;
}

export interface Kit {
  tone(options: Tone): void;
  noise(options: Noise): void;
  /** A random number around 1, so repeats never sound stamped. */
  vary(amount: number): number;
  random(): number;
}

/** Shared by every sound on one audio context. */
export interface Desk {
  ctx: BaseAudioContext;
  out: AudioNode;
  echo: AudioNode;
  static: AudioBuffer;
}

const QUIET = 0.0001;

export function createDesk(ctx: BaseAudioContext, random: () => number = Math.random): Desk {
  const rate = ctx.sampleRate;
  const hiss = ctx.createBuffer(1, rate, rate);
  const samples = hiss.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = random() * 2 - 1;

  // Catches the peaks when several sounds land together.
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  const master = ctx.createGain();
  master.gain.value = 0.75;
  limiter.connect(master).connect(ctx.destination);

  // A small room: noise dying away.
  const room = ctx.createBuffer(2, Math.floor(rate * ECHO_S), rate);
  for (let c = 0; c < 2; c++) {
    const data = room.getChannelData(c);
    for (let i = 0; i < data.length; i++) {
      data[i] = (random() * 2 - 1) * Math.pow(1 - i / data.length, 3.2);
    }
  }
  const echo = ctx.createConvolver();
  echo.buffer = room;
  const soften = ctx.createBiquadFilter();
  soften.type = "lowpass";
  soften.frequency.value = 4200;
  echo.connect(soften).connect(limiter);

  return { ctx, out: limiter, echo, static: hiss };
}

/** The building blocks, set to play from `start` at `level`. */
export function createKit(
  desk: Desk,
  start: number,
  level: number,
  random: () => number = Math.random,
): Kit {
  const { ctx } = desk;
  const main = ctx.createGain();
  main.gain.value = level;
  main.connect(desk.out);
  const send = ctx.createGain();
  send.gain.value = level;
  send.connect(desk.echo);

  const route = (node: AudioNode, echo: number) => {
    node.connect(main);
    if (echo <= 0) return;
    const amount = ctx.createGain();
    amount.gain.value = echo;
    node.connect(amount).connect(send);
  };

  const shape = (at: number, dur: number, gain: number, attack: number, hold = 0) => {
    const node = ctx.createGain();
    const peakAt = at + attack;
    node.gain.setValueAtTime(QUIET, at);
    node.gain.linearRampToValueAtTime(gain, peakAt);
    if (hold > 0) node.gain.setValueAtTime(gain, peakAt + hold);
    node.gain.exponentialRampToValueAtTime(QUIET, Math.max(at + dur, peakAt + hold + 0.005));
    return node;
  };

  return {
    random,
    vary: (amount) => 1 + (random() * 2 - 1) * amount,

    tone({ at = 0, freq, to, type = "sine", dur, gain, attack = 0.004, hold, lowpass, echo = 0 }) {
      const t = start + at;
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      if (to) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
      const env = shape(t, dur, gain, attack, hold);
      if (lowpass) {
        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = lowpass;
        osc.connect(filter).connect(env);
      } else {
        osc.connect(env);
      }
      route(env, echo);
      osc.start(t);
      osc.stop(t + dur + 0.03);
    },

    noise({
      at = 0,
      dur,
      gain,
      attack = 0.001,
      filter = "bandpass",
      freq = 2000,
      to,
      q = 1,
      echo = 0,
      crackle = false,
    }) {
      const t = start + at;
      const src = ctx.createBufferSource();
      src.buffer = desk.static;
      src.loop = true;
      const band = ctx.createBiquadFilter();
      band.type = filter;
      band.Q.value = q;
      band.frequency.setValueAtTime(freq, t);
      if (to) band.frequency.exponentialRampToValueAtTime(to, t + dur);
      const env = shape(t, dur, gain, attack);
      if (crackle) {
        const gate = ctx.createGain();
        gate.gain.setValueAtTime(1, t);
        for (let s = 0.008; s < dur; s += 0.006 + random() * 0.026) {
          gate.gain.setValueAtTime(random() < 0.5 ? 0.04 : 0.4 + random() * 0.6, t + s);
        }
        src.connect(band).connect(gate).connect(env);
      } else {
        src.connect(band).connect(env);
      }
      route(env, echo);
      src.start(t, random() * 0.9);
      src.stop(t + dur + 0.03);
    },
  };
}
