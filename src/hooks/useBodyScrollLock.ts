import { useEffect } from "react";

interface SavedScrollStyles {
  scrollY: number;
  htmlOverflow: string;
  htmlOverscrollBehavior: string;
  bodyOverflow: string;
  bodyPosition: string;
  bodyTop: string;
  bodyLeft: string;
  bodyRight: string;
  bodyWidth: string;
  bodyPaddingRight: string;
}

let activeLockCount = 0;
let savedStyles: SavedScrollStyles | null = null;

/** Whether a window covers the page. */
export const isBodyScrollLocked = (): boolean => activeLockCount > 0;

function applyBodyScrollLock(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  const html = document.documentElement;
  const body = document.body;
  const scrollY = window.scrollY || window.pageYOffset || 0;
  const scrollbarWidth = Math.max(0, window.innerWidth - html.clientWidth);

  savedStyles = {
    scrollY,
    htmlOverflow: html.style.overflow,
    htmlOverscrollBehavior: html.style.overscrollBehavior,
    bodyOverflow: body.style.overflow,
    bodyPosition: body.style.position,
    bodyTop: body.style.top,
    bodyLeft: body.style.left,
    bodyRight: body.style.right,
    bodyWidth: body.style.width,
    bodyPaddingRight: body.style.paddingRight,
  };

  html.style.overflow = "hidden";
  html.style.overscrollBehavior = "none";
  body.style.overflow = "hidden";
  body.style.position = "fixed";
  body.style.top = `-${scrollY}px`;
  body.style.left = "0";
  body.style.right = "0";
  body.style.width = "100%";
  if (scrollbarWidth > 0) {
    body.style.paddingRight = `${scrollbarWidth}px`;
  }
}

function releaseBodyScrollLock(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (!savedStyles) return;

  const html = document.documentElement;
  const body = document.body;
  const {
    scrollY,
    htmlOverflow,
    htmlOverscrollBehavior,
    bodyOverflow,
    bodyPosition,
    bodyTop,
    bodyLeft,
    bodyRight,
    bodyWidth,
    bodyPaddingRight,
  } = savedStyles;
  savedStyles = null;

  html.style.overflow = htmlOverflow;
  html.style.overscrollBehavior = htmlOverscrollBehavior;
  body.style.overflow = bodyOverflow;
  body.style.position = bodyPosition;
  body.style.top = bodyTop;
  body.style.left = bodyLeft;
  body.style.right = bodyRight;
  body.style.width = bodyWidth;
  body.style.paddingRight = bodyPaddingRight;

  try {
    window.scrollTo(0, scrollY);
  } catch {
    // Ignore in environments where scrollTo is not implemented
  }
}

/**
 * Lock background page scrolling while a modal/overlay is open.
 * Reference-counted so nested/stacked modals don't unlock early, and uses
 * fixed body positioning + scroll restoration so iOS Safari and touch devices
 * cannot scroll the background either.
 */
export function useBodyScrollLock(locked: boolean = true): void {
  useEffect(() => {
    if (!locked) return;

    activeLockCount += 1;
    if (activeLockCount === 1) {
      applyBodyScrollLock();
    }

    return () => {
      activeLockCount = Math.max(0, activeLockCount - 1);
      if (activeLockCount === 0) {
        releaseBodyScrollLock();
      }
    };
  }, [locked]);
}
