import { useSyncExternalStore } from "react";

/**
 * Dark (the default) or stealth. Styles hang off :root[data-theme="stealth"]
 * in stealth.css. Kept on this device only, so a phone and a computer can differ.
 */
const THEME_KEY = "wwz_theme";
const PAGE_COLOR = { dark: "#0b0b0b", stealth: "#030304" };

export type Theme = keyof typeof PAGE_COLOR;

/** The browser tab in stealth mode: a short name and a plain gray icon. */
const QUIET_TITLE = "WWZ";
const QUIET_ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="4" y="4" width="24" height="24" rx="5" fill="#5f6168"/></svg>',
  );
const listeners = new Set<() => void>();
let usualTitle: string | undefined;
const usualIcons = new Map<HTMLLinkElement, { href: string; type: string }>();

export function getTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === "stealth" ? "stealth" : "dark";
  } catch {
    return "dark";
  }
}

/** Show a theme on the page, the browser's own bars included. */
export function applyTheme(theme: Theme = getTheme()): void {
  if (theme === "stealth") document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  applyTab(theme === "stealth");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", PAGE_COLOR[theme]);
  listeners.forEach((listener) => listener());
}

function applyTab(quiet: boolean): void {
  usualTitle ??= document.title;
  document.title = quiet ? QUIET_TITLE : usualTitle;
  document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]').forEach((link) => {
    const usual = usualIcons.get(link) ?? { href: link.href, type: link.type };
    usualIcons.set(link, usual);
    link.type = quiet ? "image/svg+xml" : usual.type;
    link.href = quiet ? QUIET_ICON : usual.href;
  });
}

/** Whether stealth is showing now. */
export function isStealth(): boolean {
  return typeof document !== "undefined" && document.documentElement?.dataset?.theme === "stealth";
}

function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** isStealth() for components: they redraw the moment it changes. */
export function useStealth(): boolean {
  return useSyncExternalStore(subscribeTheme, isStealth);
}

export function setTheme(theme: Theme): void {
  applyTheme(theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage blocked: it lasts until the page reloads.
  }
}

/** S on its own, outside a text box, switches stealth on or off. */
export function isStealthKey(event: KeyboardEvent): boolean {
  if (event.key.toLowerCase() !== "s" || event.repeat || event.isComposing) return false;
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  // The innermost element, inside web components too.
  const target = (event.composedPath()[0] ?? event.target) as HTMLElement | null;
  if (target?.isContentEditable) return false;
  if (target?.tagName === "INPUT") {
    return ["checkbox", "radio", "button", "range"].includes((target as HTMLInputElement).type);
  }
  return target?.tagName !== "TEXTAREA" && target?.tagName !== "SELECT";
}

// Changed in another tab.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === THEME_KEY) applyTheme();
  });
  // Capture, so an open dialog can't swallow it.
  window.addEventListener(
    "keydown",
    (event) => {
      if (isStealthKey(event)) setTheme(isStealth() ? "dark" : "stealth");
    },
    true,
  );
}
