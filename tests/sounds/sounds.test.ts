import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Kit, Noise, Synth } from "../../src/sounds/kit";
import { note, SOUNDS, type SoundName } from "../../src/sounds/library";

function record(name: SoundName, n: number) {
  const synths: Synth[] = [];
  const noises: Noise[] = [];
  const kit: Kit = {
    synth: (t) => void synths.push(t),
    kick: (at, gain) => void synths.push({ at, gain, freq: 46, dur: 0.34 }),
    noise: (t) => void noises.push(t),
    vary: () => 1,
    random: () => 0.5,
  };
  SOUNDS[name].make(kit, n);
  return { synths, noises };
}

describe("the sound library", () => {
  const all = (Object.keys(SOUNDS) as SoundName[]).flatMap((name) =>
    (SOUNDS[name].samples ?? [0]).map((n) => [name, n] as const),
  );

  it.each(all)("%s (%i) is short and only uses values Web Audio accepts", (name, n) => {
    const { synths, noises } = record(name, n);
    const parts = [...synths, ...noises];
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) {
      expect(p.at ?? 0).toBeGreaterThanOrEqual(0);
      expect(p.dur).toBeGreaterThan(0);
      expect(p.gain).toBeGreaterThan(0);
      if (p.freq !== undefined) expect(p.freq).toBeGreaterThan(20);
      if (p.freq !== undefined) expect(p.freq).toBeLessThan(16_000);
      expect(Math.abs(p.pan ?? 0)).toBeLessThanOrEqual(1);
    }
    for (const s of synths) {
      expect(s.freq * (s.from ?? 1)).toBeLessThan(16_000);
      expect((s.hold ?? 0) + (s.attack ?? 0)).toBeLessThan(s.dur);
      for (const hz of s.sweep?.slice(0, 2) ?? []) expect(hz).toBeGreaterThan(20);
    }
    const end = Math.max(...parts.map((p) => (p.at ?? 0) + p.dur));
    expect(end).toBeLessThan(SOUNDS[name].group === "Tiles" ? 0.9 : name === "victory" ? Math.max(5, n) + 0.01 : 3.5);
  });

  it("plays more notes for more points", () => {
    const notes = [4, 12, 24, 35, 70].map((points) => record("wordPlayed", points).synths.length);
    expect(notes).toEqual([...notes].sort((a, b) => a - b));
    expect(new Set(notes).size).toBe(5);
  });

  it("keeps moving tiles light, with no low notes", () => {
    for (const name of ["tilePick", "tilePlace", "tileReturn", "tileSlide", "tilesClear", "tilesShuffle"] as const) {
      const { synths, noises } = record(name, 3);
      for (const s of synths) expect(s.freq * Math.min(1, s.from ?? 1)).toBeGreaterThan(900);
      for (const n of noises) expect(n.dur > 0.05 || n.freq > 2000).toBe(true);
    }
  });

  it("keeps news to a short blip, and leaving to a click", () => {
    const length = (name: SoundName) => {
      const { synths, noises } = record(name, 0);
      return Math.max(...[...synths, ...noises].map((p) => (p.at ?? 0) + p.dur));
    };
    for (const name of ["message", "yourTurn", "zapReceived"] as const) expect(length(name)).toBeLessThan(0.2);
    expect(length("backToLobby")).toBeLessThan(0.03);
  });

  it("shimmers only while confetti falls, and fades out", () => {
    const bells = record("victory", 8).synths.filter((s) => s.freq > 2000 && s.dur === 0.3);
    expect(record("victory", 0).synths.some((s) => s.freq > 2000 && s.dur === 0.3)).toBe(false);
    expect(bells.length).toBeGreaterThan(30);
    expect(bells[bells.length - 1].at).toBeGreaterThan(7);
    expect(bells[bells.length - 1].gain).toBeLessThan(bells[0].gain / 10);
  });

  it("climbs the scale across octaves", () => {
    expect(note(5)).toBeCloseTo(note(0) * 2);
    expect(note(-5)).toBeCloseTo(note(0) / 2);
    expect(note(-1)).toBeLessThan(note(0));
  });
});

describe("playSound", () => {
  const store = new Map<string, string>();
  const dataset: Record<string, string> = {};
  const doc = { hidden: false, documentElement: { dataset }, addEventListener: () => {}, removeEventListener: () => {} };
  const made = vi.fn();
  const stopped = vi.fn();
  let endsAt = 0;
  let contexts = 0;
  let player: typeof import("../../src/sounds/player");
  let setting: typeof import("../../src/settings/sound");

  beforeEach(async () => {
    vi.resetModules();
    made.mockClear();
    stopped.mockClear();
    endsAt = 0;
    store.clear();
    contexts = 0;
    doc.hidden = false;
    dataset.look = "2";
    delete dataset.theme;
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, setTimeout: () => 0, clearTimeout: () => {} });
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    vi.stubGlobal(
      "AudioContext",
      class {
        state = "running";
        currentTime = 0;
        constructor() {
          contexts++;
        }
        resume = () => Promise.resolve();
        suspend = () => Promise.resolve();
        close = () => Promise.resolve();
      },
    );
    vi.doMock("../../src/sounds/kit", () => ({
      createDesk: () => ({}),
      createKit: () => ({ synth: made, noise: () => {}, kick: () => {}, vary: () => 1, random: () => 0.5, endsAt: () => endsAt, stop: stopped }),
    }));
    player = await import("../../src/sounds/player");
    setting = await import("../../src/settings/sound");
  });
  afterEach(() => {
    vi.doUnmock("../../src/sounds/kit");
    vi.unstubAllGlobals();
  });

  const heard = (name: SoundName) => {
    made.mockClear();
    player.playSound(name);
    return made.mock.calls.length > 0;
  };

  it("waits for the first tap", () => {
    expect(heard("tilePlace")).toBe(false);
    expect(contexts).toBe(0);
    player.wakeSound();
    expect(heard("tilePlace")).toBe(true);
  });

  it("is silent when off, in stealth, in a hidden tab, and before 2.0", () => {
    player.wakeSound();
    setting.setSoundOn(false);
    expect(heard("tilePlace")).toBe(false);
    setting.setSoundOn(true);
    expect(heard("tilePlace")).toBe(true);
    dataset.theme = "stealth";
    expect(heard("tilePlace")).toBe(false);
    delete dataset.theme;
    doc.hidden = true;
    expect(heard("tilePlace")).toBe(false);
    doc.hidden = false;
    delete dataset.look;
    expect(heard("tilePlace")).toBe(false);
  });

  it("lets one of two open windows tell the same news", () => {
    player.wakeSound();
    store.set("wwz_sound_news", `yourTurn ${Date.now() - 500}`); // The other window.
    expect(heard("yourTurn")).toBe(false);
    store.set("wwz_sound_news", `yourTurn ${Date.now() - 60_000}`);
    expect(heard("yourTurn")).toBe(true);
    expect(heard("message")).toBe(false); // It came with the turn.
  });

  it("plays one sound at a time, and the bigger one wins", () => {
    player.wakeSound();
    endsAt = 1; // Whatever starts keeps playing.
    expect(heard("message")).toBe(true);
    expect(heard("wordPlayed")).toBe(true);
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(heard("yourTurn")).toBe(false);
    expect(heard("tilePlace")).toBe(true); // Tiles always sound.
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(heard("victory")).toBe(true);
    expect(heard("wordPlayed")).toBe(false);
    expect(heard("backToLobby")).toBe(true);
    expect(stopped).toHaveBeenCalledTimes(3);
    endsAt = 0;
    expect(heard("wordPlayed")).toBe(true);
  });

  it("remembers the choice", () => {
    expect(setting.getSoundOn()).toBe(true);
    setting.setSoundOn(false);
    expect(store.get("wwz_sound")).toBe("0");
    expect(setting.getSoundOn()).toBe(false);
  });
});
