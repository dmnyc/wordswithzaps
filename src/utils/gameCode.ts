/**
 * Short game links: `wordswithzaps.top/g/<code>`.
 *
 * New games get a 10-character id, which is its own code. Games from before
 * that have a UUID; its code is the same number written in 22 characters. So
 * a code always leads back to its game with nothing to look up.
 *
 * Also used by the link previews in api/, so it can't import app code.
 */

/** No i, l, o or u: easy to read out and to type. */
const ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
const ID_LENGTH = 10;
const SHORT_ID_RE = /^[0-9a-hjkmnp-tv-z]{10}$/;

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Long enough for any UUID. */
const UUID_CODE_LENGTH = 22;

const GAME_PATH_RE = /^\/g\/([^/]+)\/?$/;

/** The id for a new game: 50 random bits. */
export function newGameId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(ID_LENGTH));
  return Array.from(bytes, (b) => ID_ALPHABET[b % 32]).join("");
}

/** The code that stands for a game in a link, or null for an id in neither form. */
export function codeOfGame(gameId: string): string | null {
  if (SHORT_ID_RE.test(gameId)) return gameId;
  if (!UUID_RE.test(gameId)) return null;
  let n = BigInt(`0x${gameId.replace(/-/g, "")}`);
  let code = "";
  while (code.length < UUID_CODE_LENGTH) {
    code = BASE58[Number(n % BigInt(58))] + code;
    n /= BigInt(58);
  }
  return code;
}

/** The game a code stands for, or null when it isn't one. */
export function gameOfCode(code: string): string | null {
  if (code.length === UUID_CODE_LENGTH) {
    let n = BigInt(0);
    for (const char of code) {
      const digit = BASE58.indexOf(char);
      if (digit < 0) return null;
      n = n * BigInt(58) + BigInt(digit);
    }
    const hex = n.toString(16).padStart(32, "0");
    if (hex.length > 32) return null;
    return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  }
  // Typed by hand: capitals, and letters that look like digits, are fine.
  const typed = code.toLowerCase().replace(/o/g, "0").replace(/[il]/g, "1");
  if (SHORT_ID_RE.test(typed)) return typed;
  const uuid = code.toLowerCase();
  return UUID_RE.test(uuid) ? uuid : null;
}

/** Whether a path is a short game link, even one with a bad code. */
export function isGamePath(pathname: string): boolean {
  return pathname === "/g" || pathname.startsWith("/g/");
}

/** The game an address opens: `/g/<code>`, or `?gameId=` from older links. */
export function gameOfUrl(url: URL): string | null {
  const code = url.pathname.match(GAME_PATH_RE)?.[1];
  if (code) return gameOfCode(code);
  const gameId = url.searchParams.get("gameId")?.trim();
  if (!gameId) return null;
  return SHORT_ID_RE.test(gameId) || /^[0-9a-f-]{8,64}$/i.test(gameId) ? gameId : null;
}
