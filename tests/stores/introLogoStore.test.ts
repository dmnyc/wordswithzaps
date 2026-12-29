import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let calm = false;
vi.mock("../../src/utils/calm", () => ({ prefersCalm: () => calm }));

const visit = async () => {
  vi.resetModules();
  return import("../../src/stores/introLogoStore");
};

describe("intro logo, once a day", () => {
  beforeEach(() => {
    calm = false;
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    });
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 29, 23, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("plays once, then again the next day", async () => {
    let intro = await visit();
    expect(intro.getIntroState()).toBe("waiting");
    intro.startIntro();
    intro.finishIntro();
    expect(intro.getIntroState()).toBe("done");

    intro = await visit();
    expect(intro.getIntroState()).toBe("done");

    vi.setSystemTime(new Date(2026, 11, 30, 0, 5));
    intro = await visit();
    expect(intro.getIntroState()).toBe("waiting");
  });

  it("doesn't use up the day if it never got to play", async () => {
    let intro = await visit();
    intro.finishIntro();
    expect(intro.getIntroState()).toBe("done");
    intro = await visit();
    expect(intro.getIntroState()).toBe("waiting");
  });

  it("never plays in stealth or with less motion", async () => {
    calm = true;
    const intro = await visit();
    expect(intro.getIntroState()).toBe("done");
  });
});
