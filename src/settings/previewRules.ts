/**
 * What a Vercel preview does differently from the live site, so changes to how
 * games are posted can be tried with test accounts first.
 */
const isPreview = (env: string | undefined) => env === "preview";

/**
 * Do new games post their moves as comments (kind 1111)? The answer is written
 * into each game when it starts, so changing it never affects a game underway.
 */
export function newGamesUseComments(
  env: string | undefined = import.meta.env.VITE_VERCEL_ENV,
): boolean {
  return isPreview(env);
}

/** Previews have no waits before or between nudges. The live site always does. */
export function nudgesWithoutWaiting(
  env: string | undefined = import.meta.env.VITE_VERCEL_ENV,
): boolean {
  return isPreview(env);
}
