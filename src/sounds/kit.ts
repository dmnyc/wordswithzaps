/**
 * The few building blocks every sound is made from: synth voices, noise and a
 * kick, shaped and mixed as they play. Nothing is recorded or downloaded.
 */

/** Seconds the room rings after a sound. */
const ROOM_S = 2.2;
/** Seconds between echoes, which bounce from side to side. */
const ECHO_GAP_S = 0.15;

interface Placement {
  /** Seconds from the start of the sound. */
  at?: number;
  /** -1 left to 1 right. */
  pan?: number;
  /** How much goes to the room and to the echoes, 0 to 1. */
  room?: number;
  echo?: number;
  /** Dip out of the way of the kick. */
  duck?: boolean;
}

export interface Synth extends Placement {
  freq: number;
  /** Start at this many times `freq` and slide to it within `glide` seconds. */
  from?: number;
  glide?: number;
  wave?: OscillatorType;
  dur: number;
  gain: number;
  attack?: number;
  /** Stay at full level this long before fading. */
  hold?: number;
  /** Copies slightly out of tune, up to `spread` cents, across the stereo field. */
  voices?: number;
  spread?: number;
  /** The filter closing (or opening): from Hz, to Hz, seconds. */
  sweep?: [from: number, to: number, seconds: number];
  /** The filter's edge: higher is sharper. */
  q?: number;
}

export interface Noise extends Placement {
  dur: number;
  gain: number;
  freq: number;
  to?: number;
  filter?: BiquadFilterType;
  q?: number;
  /** Swell up to the end instead of fading away. */
  rise?: boolean;
}

export interface Kit {
  synth(options: Synth): void;
  noise(options: Noise): void;
  /** A deep thump that everything marked `duck` makes room for. */
  kick(at: number, gain: number): void;
  /** A random number around 1, so repeats never sound stamped. */
  vary(amount: number): number;
  random(): number;
}

/** A kit whose sound can be cut short. */
export interface Playing extends Kit {
  /** When its last note is over, on the audio clock. */
  endsAt(): number;
  /** Fade it out quickly, notes still to come included. */
  stop(): void;
}

/** Shared by every sound on one audio context. */
export interface Desk {
  ctx: BaseAudioContext;
  out: AudioNode;
  room: AudioNode;
  echo: AudioNode;
  static: AudioBuffer;
}

export function createDesk(ctx: BaseAudioContext, random: () => number = Math.random): Desk {
  const rate = ctx.sampleRate;
  const gain = (value: number) => {
    const node = ctx.createGain();
    node.gain.value = value;
    return node;
  };
  const filter = (type: BiquadFilterType, freq: number) => {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = freq;
    return node;
  };
  const panner = (pan: number) => {
    const node = ctx.createStereoPanner();
    node.pan.value = pan;
    return node;
  };

  const hiss = ctx.createBuffer(1, rate * 2, rate);
  const samples = hiss.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = random() * 2 - 1;

  // Everything runs a little hot, for warmth, then through a limiter that
  // catches the peaks when several sounds land together.
  const out = gain(1);
  const warmth = ctx.createWaveShaper();
  const curve = new Float32Array(1025);
  for (let i = 0; i < curve.length; i++) {
    curve[i] = Math.tanh(1.5 * (i / 512 - 1)) / Math.tanh(1.5);
  }
  warmth.curve = curve;
  warmth.oversample = "2x";
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -12;
  limiter.knee.value = 8;
  limiter.ratio.value = 8;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.14;
  out.connect(warmth).connect(limiter).connect(gain(0.62)).connect(ctx.destination);

  // The room: noise dying away, and getting darker as it does.
  const ring = ctx.createBuffer(2, Math.floor(rate * ROOM_S), rate);
  for (let c = 0; c < 2; c++) {
    const data = ring.getChannelData(c);
    let smooth = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / data.length;
      smooth += (0.55 - 0.45 * t) * (random() * 2 - 1 - smooth);
      data[i] = smooth * Math.pow(1 - t, 3);
    }
  }
  const room = gain(1);
  const roomDelay = ctx.createDelay(0.1);
  roomDelay.delayTime.value = 0.018;
  const reverb = ctx.createConvolver();
  reverb.buffer = ring;
  room.connect(roomDelay).connect(filter("highpass", 280)).connect(reverb).connect(out);

  const echo = gain(1);
  const left = ctx.createDelay(1);
  const right = ctx.createDelay(1);
  left.delayTime.value = right.delayTime.value = ECHO_GAP_S;
  echo.connect(filter("lowpass", 3600)).connect(left);
  left.connect(panner(-0.75)).connect(out);
  left.connect(right);
  right.connect(panner(0.75)).connect(out);
  right.connect(gain(0.38)).connect(left);

  return { ctx, out, room, echo, static: hiss };
}

/** The building blocks, set to play from `start` at `level`. */
export function createKit(
  desk: Desk,
  start: number,
  level: number,
  random: () => number = Math.random,
): Playing {
  const { ctx } = desk;
  const bus = (to: AudioNode) => {
    const node = ctx.createGain();
    node.gain.value = level;
    node.connect(to);
    return node;
  };
  let last = start;
  const main = bus(desk.out);
  const room = bus(desk.room);
  const echo = bus(desk.echo);
  const ducked = ctx.createGain();
  ducked.connect(main);

  const place = (node: AudioNode, { pan = 0, duck, ...sends }: Placement) => {
    const at = ctx.createStereoPanner();
    at.pan.value = pan;
    node.connect(at).connect(duck ? ducked : main);
    const send = (amount: number | undefined, to: AudioNode) => {
      if (!amount) return;
      const share = ctx.createGain();
      share.gain.value = amount;
      at.connect(share).connect(to);
    };
    send(sends.room, room);
    send(sends.echo, echo);
  };

  const synth = (o: Synth) => {
    const { freq, dur, gain, attack = 0.004, hold = 0, voices = 1, spread = 0 } = o;
    const t = start + (o.at ?? 0);
    const end = t + dur + 0.3;
    last = Math.max(last, t + dur);

    const env = ctx.createGain();
    const fadeAt = t + attack + hold;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(gain, t + attack);
    env.gain.setValueAtTime(gain, fadeAt);
    env.gain.setTargetAtTime(0, fadeAt, Math.max(0.004, (dur - attack - hold) / 4.5));

    let into: AudioNode = env;
    if (o.sweep) {
      const [from, to, seconds] = o.sweep;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.Q.value = o.q ?? 1;
      filter.frequency.setValueAtTime(from, t);
      filter.frequency.exponentialRampToValueAtTime(to, t + seconds);
      filter.connect(env);
      into = filter;
    }

    for (let i = 0; i < voices; i++) {
      const side = voices > 1 ? (i / (voices - 1)) * 2 - 1 : 0;
      const osc = ctx.createOscillator();
      osc.type = o.wave ?? "sine";
      osc.frequency.setValueAtTime(freq * (o.from ?? 1), t);
      if (o.from) osc.frequency.exponentialRampToValueAtTime(freq, t + (o.glide ?? 0.05));
      osc.detune.value = side * spread;
      const share = ctx.createGain();
      share.gain.value = 1 / Math.sqrt(voices);
      osc.connect(share);
      if (voices > 1) {
        const at = ctx.createStereoPanner();
        at.pan.value = side * 0.85;
        share.connect(at).connect(into);
      } else {
        share.connect(into);
      }
      osc.start(voices > 1 ? t + random() * 0.002 : t);
      osc.stop(end);
    }
    place(env, o);
  };

  const noise = (o: Noise) => {
    const { dur, gain } = o;
    const t = start + (o.at ?? 0);
    last = Math.max(last, t + dur);
    const src = ctx.createBufferSource();
    src.buffer = desk.static;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = o.filter ?? "bandpass";
    filter.Q.value = o.q ?? 0.9;
    filter.frequency.setValueAtTime(o.freq, t);
    if (o.to) filter.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    const env = ctx.createGain();
    if (o.rise) {
      env.gain.setValueAtTime(0.0005, t);
      env.gain.exponentialRampToValueAtTime(gain, t + dur);
      env.gain.linearRampToValueAtTime(0, t + dur + 0.012);
    } else {
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(gain, t + 0.001);
      env.gain.setTargetAtTime(0, t + 0.001, dur / 4.5);
    }
    src.connect(filter).connect(env);
    place(env, o);
    src.start(t, random());
    src.stop(t + dur + 0.2);
  };

  return {
    random,
    vary: (amount) => 1 + (random() * 2 - 1) * amount,
    synth,
    noise,
    endsAt: () => last,
    stop() {
      for (const { gain } of [main, room, echo]) {
        gain.setValueAtTime(level, ctx.currentTime);
        gain.setTargetAtTime(0, ctx.currentTime, 0.025);
      }
    },
    kick(at, gain) {
      synth({ at, freq: 46, from: 4.2, glide: 0.07, dur: 0.34, gain, attack: 0.001 });
      noise({ at, dur: 0.012, gain: gain * 0.25, freq: 3200 });
      ducked.gain.setValueAtTime(0.18, start + at);
      ducked.gain.linearRampToValueAtTime(1, start + at + 0.2);
    },
  };
}
