/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_BREEZ_SPARK_API_KEY: string;
  /** Set by vite.config.ts: true only for Vercel preview deployments. */
  readonly VITE_PREVIEW_BUILD: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
