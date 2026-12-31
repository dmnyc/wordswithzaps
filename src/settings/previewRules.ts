/**
 * What a Vercel preview does differently from the live site, so things can be
 * tried with test accounts.
 */
const isPreview = (env: string | undefined) => env === "preview";

/** Previews have no waits before or between nudges. The live site always does. */
export function nudgesWithoutWaiting(
  env: string | undefined = import.meta.env.VITE_VERCEL_ENV,
): boolean {
  return isPreview(env);
}
