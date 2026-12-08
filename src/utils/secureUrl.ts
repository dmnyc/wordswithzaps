/**
 * Helpers that keep untrusted URLs from Nostr data (profile pictures, relay
 * lists) from loading insecure content. The app is served over HTTPS, so a
 * plain http:// image or ws:// socket makes Chrome mark the whole site
 * "Not secure", and any request to a private address (localhost, LAN IPs,
 * .local hosts) triggers Chrome's local network permission prompt.
 */

const PRIVATE_SUFFIXES = [".local", ".localhost", ".lan", ".home", ".internal", ".home.arpa", ".onion"];

/** True when a hostname points at this machine or a private network. */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) return true;
  if (host === "localhost" || host === "0.0.0.0") return true;
  if (PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT / Tailscale
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }

  if (host.includes(":")) {
    // IPv6 loopback, unique-local (fc00::/7), link-local (fe80::/10)
    return host === "::" || host === "::1" || /^f[cd]/.test(host) || /^fe[89ab]/.test(host);
  }

  // Single-label names (e.g. "umbrel") only resolve on a local network.
  return !host.includes(".");
}

/**
 * Whether the app may open a WebSocket to this relay: wss:// to a public host.
 * Local relays are allowed only while the app itself runs on localhost (dev).
 */
export function isAllowedRelayUrl(url: string, pageHost = currentPageHost()): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "wss:" && parsed.protocol !== "ws:") return false;
  if (!parsed.hostname) return false;

  const privateHost = isPrivateHost(parsed.hostname);
  if (privateHost || parsed.protocol === "ws:") {
    return privateHost && pageHost !== null && isPrivateHost(pageHost);
  }
  return true;
}

/**
 * Make an image URL safe to load on an HTTPS page: http:// is upgraded to
 * https://, private-network hosts are dropped, and anything that isn't an
 * http(s), data:image or same-origin path is rejected.
 */
export function secureImageUrl(src: unknown): string | undefined {
  if (typeof src !== "string") return undefined;
  const trimmed = src.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("data:image/")) return trimmed;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
  if (isPrivateHost(parsed.hostname)) return undefined;
  parsed.protocol = "https:";
  if (parsed.port === "80") parsed.port = "";
  return parsed.toString();
}

// Outside a browser (tests, scripts) there is no HTTPS page to protect, so
// behave like local development.
function currentPageHost(): string | null {
  return typeof location !== "undefined" ? location.hostname : "localhost";
}
