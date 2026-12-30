import type { PrizeFamily } from "./catalog";
import type { FamilyProgress } from "./rules";

/** What's left to reach the next level, as a bar and a line of text. */
export function nextStep(family: PrizeFamily, progress: FamilyProgress, earned: number) {
  if (earned >= family.levels.length) return null;
  const next = family.levels[earned];
  // Get Good is one win per difficulty: a bar would say nothing.
  if (family.id === "get-good") return { next, ratio: null, text: null };
  const value = progress.value;
  const ratio = Math.min(1, value / next.target);
  const text =
    family.id === "big-if-true"
      ? `Best move: ${value} ${value === 1 ? "point" : "points"}`
      : `${Math.min(value, next.target)} of ${next.target}`;
  return { next, ratio, text };
}
