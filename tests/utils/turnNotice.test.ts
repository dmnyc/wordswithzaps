import { afterEach, describe, expect, it, vi } from "vitest";
import { askToNotify, notifyTurn } from "../../src/utils/turnNotice";

const ANDROID =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
const DESKTOP =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";

function browser(userAgent: string, permission: string, throws = false) {
  const created = vi.fn();
  const requestPermission = vi.fn(async () => "granted");
  class Fake {
    static permission = permission;
    static requestPermission = requestPermission;
    constructor(title: string) {
      created(title);
      if (throws) throw new TypeError("Illegal constructor");
    }
  }
  vi.stubGlobal("window", { Notification: Fake });
  vi.stubGlobal("Notification", Fake);
  vi.stubGlobal("navigator", { userAgent });
  return { created, requestPermission };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("turn notices", () => {
  it("doesn't throw when the browser refuses to create one", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { created } = browser(DESKTOP, "granted", true);
    expect(() => notifyTurn()).not.toThrow();
    expect(created).toHaveBeenCalledOnce();
  });

  it("neither asks nor notifies in Chrome on Android, even when already allowed", () => {
    const allowed = browser(ANDROID, "granted", true);
    notifyTurn();
    expect(allowed.created).not.toHaveBeenCalled();
    const unasked = browser(ANDROID, "default");
    askToNotify();
    expect(unasked.requestPermission).not.toHaveBeenCalled();
  });

  it("still asks and notifies on a computer", () => {
    const unasked = browser(DESKTOP, "default");
    askToNotify();
    expect(unasked.requestPermission).toHaveBeenCalledOnce();
    const allowed = browser(DESKTOP, "granted");
    notifyTurn();
    expect(allowed.created).toHaveBeenCalledWith("Words With Zaps");
  });

  it("keeps the game's name out of the notice in stealth mode", () => {
    vi.stubGlobal("document", { documentElement: { dataset: { theme: "stealth" } } });
    const { created } = browser(DESKTOP, "granted");
    notifyTurn();
    expect(created).toHaveBeenCalledWith("WWZ");
  });

  it("does nothing where notifications don't exist", () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { userAgent: DESKTOP });
    expect(() => (askToNotify(), notifyTurn())).not.toThrow();
  });
});
