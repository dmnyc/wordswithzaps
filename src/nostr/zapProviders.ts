/**
 * Did a real wallet service sign this zap receipt? A receipt is just a note, so
 * anyone can publish one for a payment that never happened. The recipient's
 * Lightning address says which key its service signs with (NIP-57).
 */
import { fetchLnurl } from "../wallet/lnurlFetch";
import { fetchProfile } from "./profiles";
import { hasValidSignature, isPubkey, readZapRequest } from "./zapRequest";

const STORAGE_KEY = "wwz_zap_providers";
const MAX_PEOPLE = 300;
/** No answer by then: show the zap rather than hold up the page. */
const LOOKUP_MS = 5_000;
const ASK_AGAIN_MS = 10 * 60_000;

/**
 * Services many players use, as their Lightning addresses gave them on
 * December 28, 2026. Saves a lookup, and keeps older zaps for people who have
 * since moved to another service.
 */
const KNOWN_SERVICES = new Set([
  "f81611363554b64306467234d7396ec88455707633f54738f6c4683535098cd3", // primal.net
  "79f00d3f5a19ec806189fcab03c1be4ff81d18ee4f653c88fac41fe03570f432", // getalby.com
  "be1d89794bf92de5dd64c1e60f6a2c70c140abac9932418fee30c5c637fe9479", // walletofsatoshi.com
  "e0c0ab7eb126bd4bd7168219c3dd195eb5ad92b7d7807ed2dda57f69c7c5d20d", // coinos.io
  "8fe53b37518e3dbe9bab26d912292001d8b882de9456b7b08b615f912dc8bf4a", // blink.sv
  "8576fd19bfe693cba6f0aee33b8427334306846ec61b65e2d617209e1c021046", // npub.cash
  "06e5570db1abc7a22197ab241bc8efec1e847929b14e5e3c3dba318617f4ab9f", // rizful.com
  "edbb10fda61efd662aee5355122bd0a30573558b54e29785cdaf421ba845323a", // bitrefill.me
]);

export interface ReceiptEvent {
  id?: string;
  kind?: number;
  pubkey: string;
  created_at?: number;
  content: string;
  tags: string[][];
  sig?: string;
}

/** Every key each person's Lightning address has given, newest first. */
function loadKeys(): Record<string, string[]> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

function keysOf(pubkey: string): string[] {
  const keys = loadKeys()[pubkey];
  return Array.isArray(keys) ? keys : [];
}

function remember(pubkey: string, key: string): void {
  const { [pubkey]: mine, ...others } = loadKeys();
  const keys = [key, ...(Array.isArray(mine) ? mine : []).filter((k) => k !== key)].slice(0, 5);
  const kept = Object.entries(others).slice(0, MAX_PEOPLE - 1);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries([[pubkey, keys], ...kept])));
  } catch {
    // Storage full or blocked: asked again next time.
  }
}

const lookups = new Map<string, { at: number; answer: Promise<boolean> }>();

/** Asks a person's wallet service for its key. Resolves to whether it answered. */
function lookUp(pubkey: string): Promise<boolean> {
  const recent = lookups.get(pubkey);
  if (recent && Date.now() - recent.at < ASK_AGAIN_MS) return recent.answer;
  const ask = async (): Promise<boolean> => {
    const [name, domain] = (await fetchProfile(pubkey))?.lud16?.trim().split("@") ?? [];
    if (!name || !domain) return false;
    const { nostrPubkey } = await fetchLnurl<{ nostrPubkey?: unknown }>(
      `https://${domain}/.well-known/lnurlp/${encodeURIComponent(name)}`,
      LOOKUP_MS,
    );
    if (isPubkey(nostrPubkey)) remember(pubkey, nostrPubkey);
    return true;
  };
  const answer = Promise.race([
    ask().catch(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), LOOKUP_MS)),
  ]);
  lookups.set(pubkey, { at: Date.now(), answer });
  return answer;
}

/**
 * False for receipts whose sender didn't sign the request, and for ones not
 * signed by the recipient's wallet service. When the service can't be asked
 * and was never seen before, the zap gets the benefit of the doubt.
 */
export async function isGenuineReceipt(event: ReceiptEvent): Promise<boolean> {
  const request = readZapRequest(event.tags);
  if (!request || !hasValidSignature(event)) return false;
  if (KNOWN_SERVICES.has(event.pubkey)) return true;
  const recipient = request.tags.find((t) => t[0] === "p")![1].toLowerCase();
  if (keysOf(recipient).includes(event.pubkey)) return true;
  const answered = await lookUp(recipient);
  const keys = keysOf(recipient);
  return keys.includes(event.pubkey) || (!answered && keys.length === 0);
}

/** The events with fake zap receipts taken out; other kinds pass through. */
export async function withoutFakeZaps<T extends ReceiptEvent>(events: T[]): Promise<T[]> {
  const genuine = await Promise.all(
    events.map((event) => event.kind !== 9735 || isGenuineReceipt(event)),
  );
  return events.filter((_, i) => genuine[i]);
}
