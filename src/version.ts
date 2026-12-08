/** App version (from package.json at build time) and the short commit hash. */
export const APP_VERSION: string = import.meta.env.VITE_APP_VERSION || "dev";

const COMMIT_HASH: string =
  import.meta.env.VITE_COMMIT_SHA || import.meta.env.VITE_GIT_SHA || "dev";

export const SHORT_COMMIT = COMMIT_HASH === "dev" ? "dev" : COMMIT_HASH.slice(0, 7);
