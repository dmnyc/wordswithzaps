/**
 * The animation buttons and the ?demo=motion and ?demo=sounds pages also ship in Vercel previews,
 * so a change can be tried there before it goes live. Never on the live site.
 */
export const ANIMATION_TOOLS: boolean =
  import.meta.env.DEV || import.meta.env.VITE_PREVIEW_BUILD;
