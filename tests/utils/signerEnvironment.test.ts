import { describe, it, expect } from "vitest";
import {
  detectSignerEnvironment,
  getSignerDisplayLabel,
  formatNip07UiError,
  waitForNip07,
  type SignerWindowLike,
} from "../../src/utils/signerEnvironment";

const ANDROID_WEBVIEW_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36";

const IOS_WEBVIEW_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

const IOS_SAFARI_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

const DESKTOP_CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

describe("detectSignerEnvironment", () => {
  it("detects Amethyst in-app browser via __amethystBrowserExtras and enables one-tap sign-in", () => {
    const env = detectSignerEnvironment(
      {
        nostr: { getPublicKey: async () => "pub" },
        __amethystBrowserExtras: true,
        __nappletNip07: true,
      },
      { userAgent: ANDROID_WEBVIEW_UA },
    );

    expect(env.hasNip07).toBe(true);
    expect(env.isAmethyst).toBe(true);
    expect(env.isNappletHost).toBe(true);
    expect(env.isInClientBrowser).toBe(true);
    expect(env.clientName).toBe("Amethyst");
    expect(env.nip07Title).toBe("Sign in with Amethyst");
    expect(env.nip07ShortLabel).toBe("Amethyst Signer");
    expect(env.nip07ReadyBadgeText).toBe("Amethyst built-in signer ready");
    expect(env.collapseAlternativeSigners).toBe(true);
    expect(env.preferRemoteSigner).toBe(false);
  });

  it("detects a generic NIP-5D napplet host without Amethyst extras", () => {
    const env = detectSignerEnvironment(
      {
        nostr: { getPublicKey: async () => "pub" },
        __nappletDirectBridge: true,
      },
      { userAgent: ANDROID_WEBVIEW_UA },
    );

    expect(env.isAmethyst).toBe(false);
    expect(env.isNappletHost).toBe(true);
    expect(env.isInClientBrowser).toBe(true);
    expect(env.clientName).toBeNull();
    expect(env.nip07Title).toBe("Built-in Nostr signer");
    expect(env.nip07ShortLabel).toBe("Built-in Signer");
    expect(env.collapseAlternativeSigners).toBe(true);
  });

  it("detects Keychat via flutter_inappwebview and nostr.onAccountChanged", () => {
    const env = detectSignerEnvironment(
      {
        nostr: {
          getPublicKey: async () => "pub",
          onAccountChanged: () => {},
        },
        flutter_inappwebview: {},
      },
      { userAgent: IOS_WEBVIEW_UA },
    );

    expect(env.isKeychat).toBe(true);
    expect(env.clientName).toBe("Keychat");
    expect(env.nip07Title).toBe("Sign in with Keychat");
    expect(env.nip07ShortLabel).toBe("Keychat Signer");
    expect(env.collapseAlternativeSigners).toBe(true);
  });

  it("detects Nostur iOS WKWebView (no Safari/ token + window.nostr) as an in-client signer", () => {
    const env = detectSignerEnvironment(
      {
        nostr: { getPublicKey: async () => "pub" },
      },
      { userAgent: IOS_WEBVIEW_UA },
    );

    expect(env.hasNip07).toBe(true);
    expect(env.isWebView).toBe(true);
    expect(env.isIosSafari).toBe(false);
    expect(env.isInClientBrowser).toBe(true);
    expect(env.clientName).toBeNull();
    expect(env.nip07Title).toBe("Built-in Nostr signer");
    expect(env.collapseAlternativeSigners).toBe(true);
  });

  it("detects iOS Safari with a NIP-07 extension (e.g. Nostr Build Shack / Nostash) for one-tap sign-in", () => {
    const env = detectSignerEnvironment(
      {
        nostr: { getPublicKey: async () => "pub" },
      },
      { userAgent: IOS_SAFARI_UA },
    );

    expect(env.hasNip07).toBe(true);
    expect(env.isMobile).toBe(true);
    expect(env.isIosSafari).toBe(true);
    expect(env.isInClientBrowser).toBe(false);
    expect(env.isMobileBrowserSigner).toBe(true);
    expect(env.clientName).toBeNull();
    expect(env.nip07Title).toBe("Sign in with Safari signer");
    expect(env.nip07ShortLabel).toBe("Safari Signer");
    expect(env.nip07ReadyBadgeText).toBe("Safari Nostr signer ready");
    expect(env.collapseAlternativeSigners).toBe(true);
    expect(env.preferRemoteSigner).toBe(false);
  });

  it("promotes Remote Signer on iOS Safari when no NIP-07 extension is active", () => {
    const env = detectSignerEnvironment({}, { userAgent: IOS_SAFARI_UA });

    expect(env.hasNip07).toBe(false);
    expect(env.isMobile).toBe(true);
    expect(env.isIosSafari).toBe(true);
    expect(env.isInClientBrowser).toBe(false);
    expect(env.isMobileBrowserSigner).toBe(false);
    expect(env.preferRemoteSigner).toBe(true);
    expect(env.collapseAlternativeSigners).toBe(false);
  });

  it("keeps standard desktop layout when a desktop browser extension is present", () => {
    const env = detectSignerEnvironment(
      {
        nostr: { getPublicKey: async () => "pub" },
      },
      { userAgent: DESKTOP_CHROME_UA },
    );

    expect(env.hasNip07).toBe(true);
    expect(env.isMobile).toBe(false);
    expect(env.isInClientBrowser).toBe(false);
    expect(env.isMobileBrowserSigner).toBe(false);
    expect(env.collapseAlternativeSigners).toBe(false);
    expect(env.preferRemoteSigner).toBe(false);
    expect(env.nip07Title).toBe("Browser extension");
    expect(env.nip07ShortLabel).toBe("Extension");
  });
});

describe("getSignerDisplayLabel", () => {
  it("uses the detected signer label for nip07 sessions", () => {
    const amethystEnv = detectSignerEnvironment(
      { nostr: {}, __amethystBrowserExtras: true },
      { userAgent: ANDROID_WEBVIEW_UA },
    );
    expect(getSignerDisplayLabel("nip07", amethystEnv)).toBe("Amethyst Signer");

    const safariEnv = detectSignerEnvironment(
      { nostr: {} },
      { userAgent: IOS_SAFARI_UA },
    );
    expect(getSignerDisplayLabel("nip07", safariEnv)).toBe("Safari Signer");

    expect(getSignerDisplayLabel("nip46", amethystEnv)).toBe("Remote Signer");
    expect(getSignerDisplayLabel("private-key", amethystEnv)).toBe(
      "Private Key",
    );
    expect(getSignerDisplayLabel(null, amethystEnv)).toBe("—");
  });
});

describe("formatNip07UiError", () => {
  it("tailors denial and timeout errors to the detected client", () => {
    const amethystEnv = detectSignerEnvironment(
      { nostr: {}, __amethystBrowserExtras: true },
      { userAgent: ANDROID_WEBVIEW_UA },
    );
    expect(formatNip07UiError("User rejected request", amethystEnv)).toContain(
      "Amethyst's signer",
    );
    expect(formatNip07UiError("Request timed out", amethystEnv)).toContain(
      "Amethyst's signer",
    );
  });

  it("gives mobile-appropriate guidance when no NIP-07 provider is found on mobile", () => {
    const mobileEnv = detectSignerEnvironment({}, { userAgent: IOS_SAFARI_UA });
    const msg = formatNip07UiError("No NIP-07 extension found", mobileEnv);
    expect(msg).toContain("Amethyst");
    expect(msg).toContain("Shack");
    expect(msg).toContain("Signer app");
  });
});

describe("waitForNip07", () => {
  it("resolves immediately when window.nostr is already injected", async () => {
    const found = await waitForNip07(500, { nostr: {} });
    expect(found).toBe(true);
  });

  it("resolves as soon as nostr:ready fires with window.nostr attached", async () => {
    const listeners = new Set<() => void>();
    const fakeWin: SignerWindowLike = {
      addEventListener: (type, fn) => {
        if (type === "nostr:ready") listeners.add(fn);
      },
      removeEventListener: (type, fn) => {
        if (type === "nostr:ready") listeners.delete(fn);
      },
    };

    const promise = waitForNip07(1000, fakeWin);
    fakeWin.nostr = { getPublicKey: async () => "pub" };
    listeners.forEach((fn) => fn());

    expect(await promise).toBe(true);
    expect(listeners.size).toBe(0);
  });

  it("resolves false after timeout when no provider appears", async () => {
    const found = await waitForNip07(60, {});
    expect(found).toBe(false);
  });
});
