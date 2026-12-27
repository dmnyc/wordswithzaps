/**
 * NIP-05 addresses (name@domain): whether the domain really lists the player's
 * key, and the domain's icon. Anyone can type any address into their profile,
 * so nothing may look official until the domain confirms it.
 */
import { loadListedKeys } from "../hooks/useListedKey";
import { isPrivateHost } from "../utils/secureUrl";

export interface Nip05Address {
  name: string;
  domain: string;
  /** As shown: "_@example.com" is just "example.com". */
  label: string;
}

const TIMEOUT_MS = 6000;
/** Our own bare domain redirects, which browsers refuse to follow here. */
const OWN_DOMAINS = ["wordswithzaps.top", "www.wordswithzaps.top"];

/**
 * Sites whose answers browsers can't read (primal.net sends its CORS header
 * twice). vercel.json passes these through; a new one must be added there too.
 */
export const PASSED_THROUGH = ["primal.net"];

export function parseNip05(value: string | undefined): Nip05Address | null {
  const text = value?.trim() ?? "";
  // "example.com" alone means the domain's own name, "_".
  const match = /^(?:([\w.-]+)@)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i.exec(text);
  if (!match) return null;
  const name = match[1] ?? "_";
  const domain = match[2].toLowerCase();
  if (isPrivateHost(domain)) return null;
  return { name, domain, label: name === "_" ? domain : `${name}@${domain}` };
}

/** Whether a domain's nostr.json gives this name to this key. */
export function namesKey(file: unknown, name: string, pubkey: string): boolean {
  const names = (file as { names?: unknown } | null)?.names;
  if (!names || typeof names !== "object") return false;
  return Object.entries(names).some(
    ([n, key]) =>
      n.toLowerCase() === name.toLowerCase() &&
      typeof key === "string" &&
      key.toLowerCase() === pubkey.toLowerCase(),
  );
}

async function ask({ name, domain }: Nip05Address): Promise<unknown> {
  if (OWN_DOMAINS.includes(domain)) return loadListedKeys();
  const file = PASSED_THROUGH.includes(domain)
    ? `/nip05/${domain}`
    : `https://${domain}/.well-known/nostr.json`;
  const res = await fetch(
    `${file}?name=${encodeURIComponent(name)}`,
    {
      // NIP-05: redirects must not be followed.
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const checks = new Map<string, Promise<boolean>>();

/** True once the domain confirms the address. Asked once per visit. */
export function verifyNip05(address: Nip05Address, pubkey: string): Promise<boolean> {
  const key = `${address.label.toLowerCase()} ${pubkey.toLowerCase()}`;
  let check = checks.get(key);
  if (!check) {
    check = ask(address).then(
      (file) => namesKey(file, address.name, pubkey),
      () => {
        // No answer isn't a no: ask again next time it's shown.
        checks.delete(key);
        return false;
      },
    );
    checks.set(key, check);
  }
  return check;
}

/** Where sites usually keep their icon. A page sent instead fails to load. */
const ICON_PATHS = ["/favicon.ico", "/favicon.svg", "/favicon.png", "/apple-touch-icon.png"];
/** Popular sites that keep it somewhere else. */
const KNOWN_ICONS: Record<string, string> = {
  "primal.net": "https://primal.net/public/favicon_192x192.png",
};

function loads(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(false), TIMEOUT_MS);
    const done = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok);
    };
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.referrerPolicy = "no-referrer";
    img.src = src;
  });
}

const icons = new Map<string, Promise<string | null>>();

/** The domain's icon, or null when it has none in the usual places. */
export function findFavicon(domain: string): Promise<string | null> {
  let icon = icons.get(domain);
  if (!icon) {
    icon = (async () => {
      const origin = OWN_DOMAINS.includes(domain) ? "" : `https://${domain}`;
      const known = KNOWN_ICONS[domain];
      for (const src of known ? [known] : ICON_PATHS.map((path) => origin + path)) {
        if (await loads(src)) return src;
      }
      return null;
    })();
    icons.set(domain, icon);
  }
  return icon;
}
