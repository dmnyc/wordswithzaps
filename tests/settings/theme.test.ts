import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyTheme, getTheme, isStealthKey, onStealthSwitch, setTheme } from "../../src/settings/theme";

const store = new Map<string, string>();
const icon = { href: "/favicon.svg", type: "image/svg+xml" };
const doc = { title: "Words With Zaps", documentElement: { dataset: {} as Record<string, string> } };
const meta = { content: "", setAttribute: (_: string, value: string) => void (meta.content = value) };
const root = doc.documentElement;

beforeEach(() => {
  store.clear();
  root.dataset = {};
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
  vi.stubGlobal("document", Object.assign(doc, { querySelector: () => meta, querySelectorAll: () => [icon] }));
});
afterEach(() => vi.unstubAllGlobals());

describe("theme", () => {
  it("is dark until stealth is picked, and remembers the choice", () => {
    applyTheme();
    expect(root.dataset.theme).toBeUndefined();
    setTheme("stealth");
    expect(root.dataset.theme).toBe("stealth");
    expect(meta.content).toBe("#030304");
    expect(getTheme()).toBe("stealth");
    expect(doc.title).toBe("WWZ");
    expect(icon.href).toMatch(/^data:image/);
    setTheme("dark");
    expect(doc.title).toBe("Words With Zaps");
    expect(icon.href).toBe("/favicon.svg");
    expect(root.dataset.theme).toBeUndefined();
    expect(meta.content).toBe("#0b0b0b");
    expect(getTheme()).toBe("dark");
  });

  it("still switches when storage is blocked", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(getTheme()).toBe("dark");
    setTheme("stealth");
    expect(root.dataset.theme).toBe("stealth");
  });

  it("says it switched, and how to undo the S key", () => {
    const said: string[] = [];
    const stop = onStealthSwitch((message) => said.push(message));
    setTheme("stealth");
    setTheme("dark");
    setTheme("stealth", true);
    setTheme("dark", true);
    applyTheme("stealth"); // Another tab's switch, or the page loading.
    stop();
    setTheme("stealth");
    expect(said).toEqual([
      "Stealth mode on",
      "Stealth mode off",
      "Stealth mode on. Press S to undo.",
      "Stealth mode off. Press S to undo.",
    ]);
  });

  it("switches with S, but not while typing or with a modifier", () => {
    const press = (key: string, target: object = { tagName: "BODY" }, extra: object = {}) =>
      isStealthKey({ key, target, composedPath: () => [target], ...extra } as unknown as KeyboardEvent);
    expect(press("s")).toBe(true);
    expect(press("S")).toBe(true);
    expect(press("s", { tagName: "INPUT", type: "checkbox" })).toBe(true);
    expect(press("d")).toBe(false);
    expect(press("s", { tagName: "INPUT", type: "text" })).toBe(false);
    expect(press("s", { tagName: "TEXTAREA" })).toBe(false);
    expect(press("s", { tagName: "DIV", isContentEditable: true })).toBe(false);
    expect(press("s", undefined, { metaKey: true })).toBe(false);
    expect(press("s", undefined, { ctrlKey: true })).toBe(false);
    expect(press("s", undefined, { repeat: true })).toBe(false);
  });
});
