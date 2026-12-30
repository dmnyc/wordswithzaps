import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "path";
import { execSync } from "child_process";
import { readFileSync } from "fs";

const commitHash = (() => {
  try {
    return execSync("git rev-parse HEAD").toString().trim();
  } catch {
    return "dev";
  }
})();

const appVersion = (() => {
  try {
    const pkg = JSON.parse(readFileSync("package.json", "utf-8"));
    return pkg.version;
  } catch {
    return "0.0.0";
  }
})();

/** So the app can tell when it was given another version's list (loadWordList.ts). */
const wordCount = readFileSync("src/dictionaries/wwzwords1.txt", "utf-8")
  .split("\n")
  .filter((word) => word.trim()).length;

/**
 * NDK builds a regular expression with a lookbehind as it loads. Safari before
 * 16.4 can't, so the whole app failed to start there. Those browsers get one
 * that matches nothing: NDK only uses it to add hashtag tags to notes, which
 * we do ourselves (withNoteHashtags).
 */
function ndkWithoutLookbehind(): Plugin {
  const pattern = /var hashtagRegex = (\/\(\?<=.+\/)g;/;
  return {
    name: "ndk-without-lookbehind",
    apply: "build",
    transform(code, id) {
      if (!id.includes("@nostr-dev-kit/ndk/") || !code.includes("hashtagRegex")) return;
      const source = code.match(pattern)?.[1];
      if (!source) this.error("NDK's hashtagRegex changed: update ndkWithoutLookbehind");
      const literal = JSON.stringify(source.slice(1, -1));
      return {
        code: code.replace(
          pattern,
          () =>
            `var hashtagRegex = (() => { try { return new RegExp(${literal}, "g"); } catch { return /(?!)/g; } })();`,
        ),
        map: null,
      };
    },
  };
}

/** The live version, for pages left open to compare with (updateStore.ts). */
function versionFile(): Plugin {
  return {
    name: "version-file",
    apply: "build",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "version.json",
        source: JSON.stringify({ version: appVersion }),
      });
    },
  };
}

/**
 * Open pages from an earlier version may still ask for the word list at its old
 * address. vercel.json sends them to the current one, whose name changes with
 * the words: stop the build when the two don't match.
 */
function wordListAddress(): Plugin {
  return {
    name: "word-list-address",
    apply: "build",
    generateBundle(_, bundle) {
      const name = Object.keys(bundle).find((file) => /^assets\/wwzwords1-.+\.txt$/.test(file));
      const { rewrites } = JSON.parse(readFileSync("vercel.json", "utf-8")) as {
        rewrites: { destination: string }[];
      };
      const old = rewrites.filter((r) => r.destination.includes("wwzwords1"));
      if (!name || old.length === 0 || old.some((r) => r.destination !== `/${name}`)) {
        this.error(`The word list is now /${name}: update its rewrites in vercel.json`);
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), ndkWithoutLookbehind(), versionFile(), wordListAddress()],
  define: {
    "import.meta.env.VITE_COMMIT_SHA": JSON.stringify(commitHash),
    "import.meta.env.VITE_APP_VERSION": JSON.stringify(appVersion),
    "import.meta.env.VITE_WORD_COUNT": JSON.stringify(wordCount),
    // "production", "preview" or "development" on Vercel; unset locally.
    "import.meta.env.VITE_VERCEL_ENV": JSON.stringify(process.env.VERCEL_ENV ?? ""),
    "import.meta.env.VITE_PREVIEW_BUILD": JSON.stringify(process.env.VERCEL_ENV === "preview"),
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
  optimizeDeps: {
    // Don't pre-bundle the Breez SDK - it has WASM that needs special handling
    exclude: ["@breeztech/breez-sdk-spark"],
  },
  build: {
    // Browsers from about 2021 on. "esnext" left newer syntax in the bundle,
    // which an older phone browser can't parse: it showed an empty page.
    target: ["es2020", "chrome87", "edge88", "firefox79", "safari14.1"],
  },
  worker: {
    format: "es",
  },
  assetsInclude: ["**/*.wasm"],
});
