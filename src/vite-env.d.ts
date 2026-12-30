/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_BREEZ_SPARK_API_KEY: string;
  /** Set by vite.config.ts: true only for Vercel preview deployments. */
  readonly VITE_PREVIEW_BUILD: boolean;
  /** Set by vite.config.ts: how many words the built-in list has. Unset in tests. */
  readonly VITE_WORD_COUNT?: number;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
