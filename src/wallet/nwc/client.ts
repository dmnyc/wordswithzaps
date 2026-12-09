/**
 * NWC (NIP-47) Wallet Client
 *
 * Self-contained Nostr Wallet Connect client built directly on `nostr-tools`.
 * Supports both NIP-44 (`nip44_v2`) and legacy NIP-04 encryption negotiated via
 * the wallet service's `kind: 13194` info event, multi-relay connections,
 * `get_info`, `get_balance`, `pay_invoice`, `make_invoice`, and
 * `list_transactions`.
 */

import {
  SimplePool,
  finalizeEvent,
  getPublicKey,
  nip04,
  nip19,
  nip44,
  type Event as NostrEvent,
  type Filter,
} from "nostr-tools";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import type { Transaction } from "../../types/wallet";

const HEX_64_RE = /^[0-9a-f]{64}$/i;
const NWC_SCHEME_RE = /^nostr\+?walletconnect:\/\//i;

const NWC_INFO_KIND = 13194;
const NWC_REQUEST_KIND = 23194;
const NWC_RESPONSE_KIND = 23195;

const INFO_EVENT_TIMEOUT_MS = 6000;
/** Per-scheme probe when the wallet's info event (and thus its encryption) is unknown. */
const ENCRYPTION_PROBE_TIMEOUT_MS = 8000;
const GET_INFO_TIMEOUT_MS = 10000;
const DEFAULT_RPC_TIMEOUT_MS = 30000;

export type NwcEncryptionScheme = "nip44_v2" | "nip04";

/** The wallet service never answered a request (vs. answering with an error). */
export class NwcTimeoutError extends Error {
  constructor(method: string) {
    super(
      `NWC request "${method}" timed out. Check that your wallet is online and the relay is reachable.`,
    );
    this.name = "NwcTimeoutError";
  }
}

export interface ParsedNwcUri {
  rawUri: string;
  walletPubkey: string;
  secretHex: string;
  relays: string[];
  lud16?: string;
}

export interface NwcCapabilities {
  pay: boolean;
  balance: boolean;
  receive: boolean;
  history: boolean;
}

export interface NwcState {
  connected: boolean;
  balance: number | null;
  alias: string | null;
  lightningAddress: string | null;
  walletPubkey: string | null;
  relays: string[];
  methods: string[];
  capabilities: NwcCapabilities;
  encryption: NwcEncryptionScheme;
}

interface Nip47Transaction {
  type: "incoming" | "outgoing";
  state?: "settled" | "pending" | "failed" | "accepted";
  invoice?: string;
  description?: string;
  description_hash?: string;
  preimage?: string;
  payment_hash?: string;
  amount: number; // msats
  fees_paid?: number; // msats
  created_at: number;
  expires_at?: number;
  settled_at?: number;
  metadata?: {
    comment?: string;
    nostr?: unknown;
    [key: string]: unknown;
  };
}

interface Nip47RpcResponse<T = Record<string, unknown>> {
  result_type?: string;
  result?: T;
  error?: {
    code?: string;
    message?: string;
  };
}

function decodeHexOrBech32Key(
  value: string,
  expectedType: "npub" | "nsec",
): string | null {
  const trimmed = value.trim();
  if (HEX_64_RE.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (trimmed.toLowerCase().startsWith(expectedType)) {
    try {
      const decoded = nip19.decode(trimmed);
      if (decoded.type === expectedType) {
        if (typeof decoded.data === "string" && HEX_64_RE.test(decoded.data)) {
          return decoded.data.toLowerCase();
        }
        if (decoded.data instanceof Uint8Array && decoded.data.length === 32) {
          return bytesToHex(decoded.data).toLowerCase();
        }
      }
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeRelayUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^wss?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "wss:" && parsed.protocol !== "ws:") return null;
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/**
 * Parse and validate a `nostr+walletconnect://` (or `nostrwalletconnect://`) URI.
 * Tolerates surrounding whitespace / line breaks from copy-paste, multiple `relay`
 * params, optional `lud16`, and hex or bech32 (`npub` / `nsec`) keys.
 */
export function parseNwcUri(input: string): ParsedNwcUri | null {
  if (typeof input !== "string") return null;
  const cleaned = input.replace(/[\r\n\t]+/g, "").trim();
  if (!NWC_SCHEME_RE.test(cleaned)) return null;

  // Replace custom scheme with https:// so WHATWG URL parses host + searchParams cleanly
  const normalizedForUrl = cleaned.replace(NWC_SCHEME_RE, "https://");
  let url: URL;
  try {
    url = new URL(normalizedForUrl);
  } catch {
    return null;
  }

  // Handle both nostr+walletconnect://<pubkey>?... and nostr+walletconnect:///<pubkey>?...
  const rawPubkey =
    url.hostname || url.pathname.replace(/^\/+/, "").split("/")[0] || "";
  const walletPubkey = decodeHexOrBech32Key(rawPubkey, "npub");
  if (!walletPubkey) return null;

  const rawSecret = url.searchParams.get("secret") || "";
  const secretHex = decodeHexOrBech32Key(rawSecret, "nsec");
  if (!secretHex) return null;

  const relayParams = url.searchParams.getAll("relay");
  const relays: string[] = [];
  const seenRelays = new Set<string>();
  for (const r of relayParams) {
    const normalized = normalizeRelayUrl(r);
    if (normalized && !seenRelays.has(normalized)) {
      seenRelays.add(normalized);
      relays.push(normalized);
    }
  }
  if (relays.length === 0) return null;

  const rawLud16 = url.searchParams.get("lud16")?.trim();
  const lud16 =
    rawLud16 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawLud16)
      ? rawLud16
      : undefined;

  return {
    rawUri: cleaned,
    walletPubkey,
    secretHex,
    relays,
    lud16,
  };
}

/**
 * Returns true if the given string is a valid NWC connection URI.
 */
export function isValidNwcUri(input: string): boolean {
  return parseNwcUri(input) !== null;
}

/**
 * Canonical deduplication key for an NWC URI so identical connections backed up
 * by different apps (with different param order or trailing slashes) collapse cleanly.
 */
export function normalizeNwcUriKey(uri: string): string {
  const parsed = parseNwcUri(uri);
  if (!parsed) return uri.trim();
  return `${parsed.walletPubkey}:${parsed.secretHex}`;
}

/**
 * Extract a friendly display hostname from a relay URL (e.g. "relay.getalby.com").
 */
export function getRelayHost(relayUrl?: string): string | null {
  if (!relayUrl) return null;
  try {
    return new URL(relayUrl).host;
  } catch {
    return null;
  }
}

/**
 * Pick a concise human-readable label for an NWC connection.
 */
export function formatNwcWalletLabel(
  parsed: ParsedNwcUri,
  alias?: string | null,
): string {
  if (alias?.trim()) return alias.trim();
  if (parsed.lud16) return parsed.lud16;
  const host = getRelayHost(parsed.relays[0]);
  if (host) return host;
  return "NWC Wallet";
}

function computeCapabilities(methods: string[]): NwcCapabilities {
  const set = new Set(methods.map((m) => m.trim().toLowerCase()).filter(Boolean));
  // If wallet didn't advertise methods at all, assume pay + balance are available
  if (set.size === 0) {
    return {
      pay: true,
      balance: true,
      receive: false,
      history: false,
    };
  }
  return {
    pay: set.has("pay_invoice"),
    balance: set.has("get_balance"),
    receive: set.has("make_invoice"),
    history: set.has("list_transactions"),
  };
}

function emptyState(): NwcState {
  return {
    connected: false,
    balance: null,
    alias: null,
    lightningAddress: null,
    walletPubkey: null,
    relays: [],
    methods: [],
    capabilities: {
      pay: false,
      balance: false,
      receive: false,
      history: false,
    },
    encryption: "nip04",
  };
}

/**
 * Standalone NIP-47 session client (one SimplePool per session).
 */
export class NwcSessionClient {
  readonly parsed: ParsedNwcUri;
  private readonly secretBytes: Uint8Array;
  private readonly clientPubkey: string;
  private readonly pool: SimplePool;
  private encryption: NwcEncryptionScheme = "nip04";
  /** True once the wallet's kind:13194 info event told us its encryption. */
  private encryptionKnown = false;
  private methods: string[] = [];
  private alias: string | null = null;
  private lud16: string | null;
  private closed = false;

  constructor(parsed: ParsedNwcUri) {
    this.parsed = parsed;
    this.secretBytes = hexToBytes(parsed.secretHex);
    this.clientPubkey = getPublicKey(this.secretBytes);
    this.lud16 = parsed.lud16 || null;
    this.pool = new SimplePool();
  }

  getEncryption(): NwcEncryptionScheme {
    return this.encryption;
  }

  isEncryptionKnown(): boolean {
    return this.encryptionKnown;
  }

  setEncryption(scheme: NwcEncryptionScheme): void {
    this.encryption = scheme;
  }

  getMethods(): string[] {
    return [...this.methods];
  }

  getAlias(): string | null {
    return this.alias;
  }

  getLightningAddress(): string | null {
    return this.lud16;
  }

  getCapabilities(): NwcCapabilities {
    return computeCapabilities(this.methods);
  }

  /**
   * Fetch wallet service `kind: 13194` info event to negotiate encryption and
   * discover advertised methods.
   */
  async fetchServiceInfoEvent(): Promise<void> {
    if (this.closed) return;
    try {
      const event = await Promise.race<NostrEvent | null>([
        this.pool.get(this.parsed.relays, {
          kinds: [NWC_INFO_KIND],
          authors: [this.parsed.walletPubkey],
        }),
        new Promise<null>((resolve) =>
          setTimeout(() => resolve(null), INFO_EVENT_TIMEOUT_MS),
        ),
      ]);

      if (!event) return;
      // Per NIP-47, an info event without an encryption tag means NIP-04 only.
      this.encryptionKnown = true;

      const encTag = event.tags.find((t) => t[0] === "encryption");
      if (encTag?.[1]) {
        const supported = encTag[1].split(/\s+/).map((s) => s.trim());
        if (supported.includes("nip44_v2")) {
          this.encryption = "nip44_v2";
        } else if (supported.includes("nip04")) {
          this.encryption = "nip04";
        }
      }

      if (event.content?.trim()) {
        const advertised = event.content
          .trim()
          .split(/\s+/)
          .filter(Boolean);
        if (advertised.length > 0) {
          this.methods = advertised;
        }
      }
    } catch {
      // Info event is advisory; proceed with defaults
    }
  }

  private async encryptPayload(plaintext: string): Promise<string> {
    if (this.encryption === "nip44_v2") {
      const convKey = nip44.v2.utils.getConversationKey(
        this.secretBytes,
        this.parsed.walletPubkey,
      );
      return nip44.v2.encrypt(plaintext, convKey);
    }
    return nip04.encrypt(
      this.secretBytes,
      this.parsed.walletPubkey,
      plaintext,
    );
  }

  private async decryptResponse(event: NostrEvent): Promise<string> {
    const encTag = event.tags.find((t) => t[0] === "encryption")?.[1];
    const looksNip04 = event.content.includes("?iv=");
    const useNip04 =
      encTag === "nip04" ||
      (!encTag && (looksNip04 || this.encryption === "nip04"));

    if (useNip04) {
      return nip04.decrypt(
        this.secretBytes,
        this.parsed.walletPubkey,
        event.content,
      );
    }

    const convKey = nip44.v2.utils.getConversationKey(
      this.secretBytes,
      this.parsed.walletPubkey,
    );
    return nip44.v2.decrypt(event.content, convKey);
  }

  /**
   * Send a NIP-47 RPC request (`kind: 23194`) and wait for the matching
   * `kind: 23195` response.
   */
  async sendRequest<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs: number = DEFAULT_RPC_TIMEOUT_MS,
  ): Promise<T> {
    if (this.closed) {
      throw new Error("NWC wallet is disconnected");
    }

    const encrypted = await this.encryptPayload(
      JSON.stringify({ method, params }),
    );
    const tags: string[][] = [["p", this.parsed.walletPubkey]];
    if (this.encryption === "nip44_v2") {
      tags.push(["encryption", "nip44_v2"]);
    }

    const reqEvent = finalizeEvent(
      {
        kind: NWC_REQUEST_KIND,
        created_at: Math.floor(Date.now() / 1000),
        tags,
        content: encrypted,
      },
      this.secretBytes,
    );

    const filter: Filter = {
      kinds: [NWC_RESPONSE_KIND],
      authors: [this.parsed.walletPubkey],
      "#p": [this.clientPubkey],
      "#e": [reqEvent.id],
    };

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      let sub: { close: (reason?: string) => void } | null = null;

      const cleanup = () => {
        clearTimeout(timer);
        if (sub) {
          try {
            sub.close();
          } catch {
            // ignore
          }
          sub = null;
        }
      };

      const finishResolve = (value: T) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      };

      const finishReject = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const timer = setTimeout(() => {
        finishReject(new NwcTimeoutError(method));
      }, timeoutMs);

      // Subscribe BEFORE publishing so we never miss an ephemeral 23195 reply
      sub = this.pool.subscribeMany(this.parsed.relays, filter, {
        onevent: (event: NostrEvent) => {
          void (async () => {
            try {
              const decrypted = await this.decryptResponse(event);
              const parsedResp = JSON.parse(decrypted) as Nip47RpcResponse<T>;
              if (parsedResp.error) {
                const code = parsedResp.error.code
                  ? ` (${parsedResp.error.code})`
                  : "";
                finishReject(
                  new Error(
                    (parsedResp.error.message || "NWC wallet returned an error") +
                      code,
                  ),
                );
                return;
              }
              finishResolve((parsedResp.result ?? {}) as T);
            } catch (err) {
              finishReject(
                err instanceof Error
                  ? err
                  : new Error("Failed to decode NWC response"),
              );
            }
          })();
        },
      });

      const publishPromises = this.pool.publish(this.parsed.relays, reqEvent);
      Promise.allSettled(publishPromises).then((results) => {
        if (results.every((r) => r.status === "rejected")) {
          finishReject(
            new Error(
              "Could not publish NWC request to the wallet relay. Please check the connection string and try again.",
            ),
          );
        }
      });
    });
  }

  async getInfo(timeoutMs: number = GET_INFO_TIMEOUT_MS): Promise<{
    alias?: string;
    methods?: string[];
    lud16?: string;
  }> {
    const result = await this.sendRequest<{
      alias?: string;
      methods?: string[];
      lud16?: string;
    }>("get_info", {}, timeoutMs);

    if (typeof result.alias === "string" && result.alias.trim()) {
      this.alias = result.alias.trim();
    }
    if (Array.isArray(result.methods) && result.methods.length > 0) {
      this.methods = result.methods.filter(
        (m): m is string => typeof m === "string" && m.length > 0,
      );
    }
    if (
      typeof result.lud16 === "string" &&
      result.lud16.includes("@") &&
      !this.lud16
    ) {
      this.lud16 = result.lud16.trim();
    }
    return result;
  }

  async getBalance(): Promise<number> {
    const result = await this.sendRequest<{ balance?: number }>(
      "get_balance",
      {},
      GET_INFO_TIMEOUT_MS,
    );
    const msats = typeof result.balance === "number" ? result.balance : 0;
    return Math.floor(msats / 1000);
  }

  async payInvoice(invoice: string): Promise<{ preimage: string }> {
    const cleaned = invoice.trim().replace(/^lightning:/i, "");
    const result = await this.sendRequest<{ preimage?: string }>(
      "pay_invoice",
      { invoice: cleaned },
      DEFAULT_RPC_TIMEOUT_MS,
    );
    return { preimage: result.preimage || "" };
  }

  async makeInvoice(
    amountSats: number,
    description?: string,
  ): Promise<{ invoice: string; paymentHash?: string }> {
    if (!Number.isFinite(amountSats) || amountSats <= 0) {
      throw new Error("Amount must be greater than 0");
    }
    const params: Record<string, unknown> = {
      amount: Math.round(amountSats) * 1000, // NIP-47 uses msats
    };
    if (description) {
      params.description = description;
    }
    const result = await this.sendRequest<{
      invoice?: string;
      payment_hash?: string;
    }>("make_invoice", params, DEFAULT_RPC_TIMEOUT_MS);

    if (!result.invoice) {
      throw new Error("Wallet did not return a Lightning invoice");
    }
    return {
      invoice: result.invoice,
      paymentHash: result.payment_hash,
    };
  }

  async listTransactions(
    options: { limit?: number; offset?: number } = {},
  ): Promise<{ transactions: Transaction[]; hasMore: boolean }> {
    const limit = options.limit ?? 30;
    const offset = options.offset ?? 0;

    const result = await this.sendRequest<{
      transactions?: Nip47Transaction[];
      total_count?: number;
    }>("list_transactions", { limit, offset }, DEFAULT_RPC_TIMEOUT_MS);

    const rawList = Array.isArray(result.transactions)
      ? result.transactions
      : [];

    const transactions: Transaction[] = rawList.map((tx, idx) => {
      let status: "pending" | "succeeded" | "failed" = "succeeded";
      if (tx.state === "pending" || tx.state === "accepted") {
        status = "pending";
      } else if (tx.state === "failed") {
        status = "failed";
      } else if (!tx.state && !tx.settled_at) {
        status = "pending";
      }

      const metaComment =
        typeof tx.metadata?.comment === "string" && tx.metadata.comment.trim()
          ? tx.metadata.comment.trim()
          : undefined;
      const metaZapJson =
        tx.metadata?.nostr && typeof tx.metadata.nostr === "object"
          ? JSON.stringify(tx.metadata.nostr)
          : undefined;

      return {
        id:
          tx.payment_hash ||
          tx.preimage ||
          `nwc-${tx.created_at}-${idx}`,
        type: tx.type === "incoming" ? "incoming" : "outgoing",
        amountSats: Math.floor((tx.amount || 0) / 1000),
        feesSats:
          typeof tx.fees_paid === "number" && tx.fees_paid > 0
            ? Math.floor(tx.fees_paid / 1000)
            : undefined,
        description: metaZapJson || tx.description || metaComment || undefined,
        invoice: tx.invoice || undefined,
        paymentHash: tx.payment_hash || undefined,
        preimage: tx.preimage || undefined,
        timestamp: tx.settled_at || tx.created_at || Math.floor(Date.now() / 1000),
        status,
      };
    });

    const hasMore =
      typeof result.total_count === "number"
        ? offset + rawList.length < result.total_count
        : rawList.length === limit;

    return { transactions, hasMore };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.pool.close(this.parsed.relays);
    } catch {
      // ignore
    }
  }
}

// ── Active NWC Session Singleton ────────────────────────────────────────

let activeClient: NwcSessionClient | null = null;
let activeUri: string | null = null;
let state: NwcState = emptyState();

type StateListener = () => void;
const stateListeners = new Set<StateListener>();

function notifyListeners(): void {
  stateListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore
    }
  });
}

function updateState(partial: Partial<NwcState>): void {
  state = { ...state, ...partial };
  notifyListeners();
}

export function getNwcState(): NwcState {
  return state;
}

export function subscribeToNwcState(listener: StateListener): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

export function isNwcConnected(): boolean {
  return state.connected && activeClient !== null;
}

export function getActiveNwcUri(): string | null {
  return activeUri;
}

export function getNwcCapabilities(): NwcCapabilities {
  return state.capabilities;
}

export function getNwcLightningAddress(): string | null {
  return state.lightningAddress;
}

/**
 * Bumped by every connect attempt and every disconnect. A connect only
 * commits if no newer connect/disconnect happened while it was verifying.
 */
let connectGeneration = 0;

export class NwcConnectAbortedError extends Error {
  constructor(message = "NWC connection was superseded before it completed.") {
    super(message);
    this.name = "NwcConnectAbortedError";
  }
}

export interface ConnectNwcOptions {
  /**
   * Called after the new session is verified, right before it replaces the
   * active session. Return false to discard the new session and keep the
   * current one untouched (throws `NwcConnectAbortedError`).
   */
  shouldCommit?: () => boolean;
}

/**
 * Connect to an NWC wallet URI, negotiate NIP-47 capabilities, and fetch balance.
 *
 * The new session is fully verified before it replaces the active one, so a
 * bad URI (or a superseded/aborted attempt) never tears down a working wallet.
 */
export async function connectNwcWallet(
  uri: string,
  options: ConnectNwcOptions = {},
): Promise<NwcState> {
  const parsed = parseNwcUri(uri);
  if (!parsed) {
    throw new Error(
      "Invalid NWC connection string. Expected nostr+walletconnect://<pubkey>?relay=...&secret=...",
    );
  }

  const generation = ++connectGeneration;
  const client = new NwcSessionClient(parsed);

  try {
    await client.fetchServiceInfoEvent();

    let verified = false;
    let initialBalance: number | null = null;

    if (!client.isEncryptionKnown()) {
      // The info event didn't arrive in time, so the wallet's encryption is
      // unknown. Defaulting to NIP-04 would make a NIP-44-only wallet silently
      // ignore us, so probe NIP-44 (modern) first, then NIP-04 (legacy).
      let schemeConfirmed = false;
      for (const scheme of ["nip44_v2", "nip04"] as const) {
        client.setEncryption(scheme);
        try {
          await client.getInfo(ENCRYPTION_PROBE_TIMEOUT_MS);
          verified = true;
          schemeConfirmed = true;
          break;
        } catch (probeErr) {
          if (probeErr instanceof NwcTimeoutError) continue;
          // The wallet answered (e.g. get_info not implemented), so this
          // scheme works; fall through to get_balance below.
          console.warn("[NWC] get_info failed, trying get_balance:", probeErr);
          schemeConfirmed = true;
          break;
        }
      }
      if (!schemeConfirmed) {
        throw new Error(
          "NWC wallet did not respond (tried NIP-44 and NIP-04). Check that the wallet is online and that this connection hasn't been revoked in your wallet app.",
        );
      }
    } else if (
      // Try get_info first to populate alias, methods, and lud16
      client.getMethods().length === 0 ||
      client.getMethods().includes("get_info")
    ) {
      try {
        await client.getInfo();
        verified = true;
      } catch (infoErr) {
        console.warn("[NWC] get_info failed, trying get_balance:", infoErr);
      }
    }

    const caps = client.getCapabilities();
    if (caps.balance || !verified) {
      try {
        initialBalance = await client.getBalance();
        verified = true;
      } catch (balErr) {
        if (!verified) {
          throw balErr;
        }
        console.warn("[NWC] Initial get_balance failed:", balErr);
      }
    }

    if (!verified) {
      throw new Error(
        "Could not communicate with NWC wallet service. Verify the connection string and relay.",
      );
    }

    if (
      generation !== connectGeneration ||
      (options.shouldCommit && !options.shouldCommit())
    ) {
      throw new NwcConnectAbortedError();
    }

    // Verified: only now replace the previous session.
    if (activeClient && activeClient !== client) {
      activeClient.close();
    }
    activeClient = client;
    activeUri = parsed.rawUri;

    const finalCapabilities = client.getCapabilities();
    state = {
      connected: true,
      balance: initialBalance,
      alias: client.getAlias(),
      lightningAddress: client.getLightningAddress(),
      walletPubkey: parsed.walletPubkey,
      relays: parsed.relays,
      methods: client.getMethods(),
      capabilities: finalCapabilities,
      encryption: client.getEncryption(),
    };
    notifyListeners();
    return state;
  } catch (error) {
    client.close();
    throw error;
  }
}

/**
 * Disconnect the active NWC session and close its relay connections.
 */
export function disconnectNwcWallet(): void {
  // Invalidate any connect that is still verifying.
  connectGeneration++;
  if (activeClient) {
    activeClient.close();
    activeClient = null;
  }
  activeUri = null;
  state = emptyState();
  notifyListeners();
}

/**
 * Refresh balance from the connected NWC wallet (returns sats).
 */
export async function getNwcBalance(): Promise<number | null> {
  if (!activeClient) return null;
  if (!state.capabilities.balance) {
    return state.balance;
  }
  const balance = await activeClient.getBalance();
  updateState({ balance });
  return balance;
}

/**
 * Pay a BOLT11 Lightning invoice via the connected NWC wallet.
 */
export async function payNwcInvoice(
  invoice: string,
): Promise<{ preimage: string }> {
  if (!activeClient) {
    throw new Error("NWC wallet not connected");
  }
  return activeClient.payInvoice(invoice);
}

/**
 * Create a BOLT11 invoice via the connected NWC wallet (NIP-47 `make_invoice`).
 */
export async function makeNwcInvoice(
  amountSats: number,
  description?: string,
): Promise<{ invoice: string; paymentHash?: string }> {
  if (!activeClient) {
    throw new Error("NWC wallet not connected");
  }
  if (!state.capabilities.receive) {
    throw new Error("This NWC wallet does not support creating invoices");
  }
  return activeClient.makeInvoice(amountSats, description);
}

/**
 * List recent transactions via the connected NWC wallet (`list_transactions`).
 */
export async function listNwcTransactions(
  options: { limit?: number; offset?: number } = {},
): Promise<{ transactions: Transaction[]; hasMore: boolean }> {
  if (!activeClient) {
    return { transactions: [], hasMore: false };
  }
  if (!state.capabilities.history) {
    return { transactions: [], hasMore: false };
  }
  return activeClient.listTransactions(options);
}
