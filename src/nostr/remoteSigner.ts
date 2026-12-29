/**
 * A session with a remote signer (NIP-46): Amber, Primal and others.
 *
 * What it relies on, checked against Amber's source (phone and desktop):
 * - A paired app is known by its key. `connect` is only for pairing.
 * - Once pairing is approved, `get_public_key` is answered without a prompt.
 *   Before that it is refused, also without a prompt. So it is the safe way to
 *   find out whether an approval happened while we were away; a second
 *   `connect` would show a second card.
 * - "no permission" means the signer doesn't know this app (anymore).
 * - `switch_relays` moves the pairing to the signer's own relays. If we miss
 *   that answer the two sides never meet again, so we never ask for it.
 */
import { whileBusy } from "../utils/busy";
import {
  BunkerSigner,
  parseBunkerInput,
  type BunkerPointer,
} from "nostr-tools/nip46";
import type { EventTemplate, VerifiedEvent } from "nostr-tools/pure";
import type { SimplePool } from "nostr-tools";
import { withVisibleTimeout } from "../utils/visibleTimeout";
import { BunkerPool } from "./bunkerPool";

/** Time to find the app, unlock it and approve. Counted while on screen. */
export const PAIRING_TIMEOUT_MS = 60_000;
const PUBKEY_TIMEOUT_MS = 30_000;
const REQUEST_TIMEOUT_MS = 60_000;
const HELLO_TIMEOUT_MS = 10_000;
/** Give a stored answer time to arrive before asking for the public key. */
const RETURN_DELAY_MS = 1_500;
/** Amber takes 10 requests a minute from an app it doesn't know yet. */
const RETURN_GAP_MS = 10_000;

export const SIGNER_SILENT = "Your signer didn't answer. Open it and try again.";
export const SIGNER_FORGOT =
  "Your signer no longer knows this app. Sign out, then pair it again.";

/**
 * What the game does while you play, so the signer can offer to allow it all
 * at once. Rare things (profile, follows, relay lists, deleting) still ask.
 */
export const SIGNER_PERMISSIONS = [
  "get_public_key",
  "sign_event:1", // posts
  "sign_event:7", // reactions
  "sign_event:9734", // zaps
  "sign_event:22242", // relay sign-in
  "sign_event:24242", // image uploads
  "sign_event:27235", // image uploads
  "sign_event:30078", // moves, settings, wallet backup
  "sign_event:30762", // scores
  "nip44_encrypt",
  "nip44_decrypt",
];

export interface SignerAppInfo {
  name: string;
  url: string;
  image: string;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The signer answered that it doesn't know us, as opposed to the person saying no. */
function isUnknownApp(message: string): boolean {
  return /^(no permission|unauthorized|not authorized|not connected|unknown client)\b/i.test(
    message.trim(),
  );
}

export class RemoteSession {
  readonly pool: BunkerPool;
  private readonly open: () => Promise<BunkerSigner>;
  private opening: Promise<BunkerSigner> | null = null;
  private signer: BunkerSigner | null = null;
  private closed = false;
  private answered = false;
  /** The signer was silent: introduce ourselves again before the next request. */
  private introduceNext = false;
  private introducing: Promise<void> | null = null;
  private onAuthUrl: ((url: string) => void) | null = null;

  private constructor(
    clientKey: Uint8Array,
    open: (session: RemoteSession) => Promise<BunkerSigner>,
  ) {
    this.pool = new BunkerPool(clientKey);
    this.open = () => open(this);
  }

  /** A session for a bunker link. Nothing is sent until the first request. */
  static forBunker(bunker: string | BunkerPointer, clientKey: Uint8Array): RemoteSession {
    return new RemoteSession(clientKey, async (session) => {
      const bp = typeof bunker === "string" ? await parseBunkerInput(bunker) : bunker;
      if (!bp || bp.relays.length === 0) {
        throw new Error("Couldn't reach your signer. Check your connection.");
      }
      return BunkerSigner.fromBunker(clientKey, bp, session.params());
    });
  }

  /** A session that waits for a signer to scan or open a nostrconnect:// link. */
  static forNostrConnect(
    uri: string,
    clientKey: Uint8Array,
    abort: AbortSignal,
  ): RemoteSession {
    return new RemoteSession(clientKey, (session) =>
      BunkerSigner.fromURI(clientKey, uri, session.params(), abort),
    );
  }

  get pointer(): BunkerPointer | null {
    return this.signer?.bp ?? null;
  }

  private params() {
    return {
      // BunkerSigner only uses the two methods BunkerPool has.
      pool: this.pool as unknown as SimplePool,
      skipSwitchRelays: true,
      // We time requests ourselves, not counting time away from the page.
      timeout: 0,
      authTimeout: 0,
      onauth: (url: string) => this.onAuthUrl?.(url),
    };
  }

  /** Open the subscription (and, for nostrconnect, wait for the signer). */
  async ready(): Promise<BunkerSigner> {
    if (this.closed) throw new Error("Signed out");
    if (!this.opening) {
      const opening = this.open().then((signer) => {
        if (this.closed) {
          signer.close().catch(() => {});
          throw new Error("Signed out");
        }
        this.signer = signer;
        return signer;
      });
      this.opening = opening;
      // Try again next time, e.g. when it failed because we were offline.
      opening.catch(() => {
        if (this.opening === opening) this.opening = null;
      });
    }
    return this.opening;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.signer?.close().catch(() => {});
    this.pool.destroy();
  }

  private async sendConnect(signer: BunkerSigner, app: SignerAppInfo | null): Promise<void> {
    const params = [signer.bp.pubkey, signer.bp.secret ?? ""];
    if (app) params.push(SIGNER_PERMISSIONS.join(","), JSON.stringify(app));
    await signer.sendRequest("connect", params);
  }

  /**
   * Ask to be paired, and return the account's public key once approved.
   * Survives switching to the signer app and back.
   */
  async pair(
    app: SignerAppInfo,
    onAuthUrl: (url: string) => void,
  ): Promise<string> {
    const signer = await this.ready();

    let returned = false;
    let lastAsked = 0;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    let approvedElsewhere!: (pubkey: string) => void;
    const askedAgain = new Promise<string>((resolve) => {
      approvedElsewhere = resolve;
    });
    const stopListening = this.pool.onReturn(() => {
      returned = true;
      if (timer || settled) return;
      const wait = Math.max(RETURN_DELAY_MS, lastAsked + RETURN_GAP_MS - Date.now());
      timer = setTimeout(() => {
        timer = null;
        if (settled) return;
        lastAsked = Date.now();
        // Refused means not approved yet: keep waiting for the answer.
        signer.getPublicKey().then(approvedElsewhere, () => {});
      }, wait);
    });

    const connected = this.sendConnect(signer, app).then(
      () => withVisibleTimeout(signer.getPublicKey(), PUBKEY_TIMEOUT_MS, "Signer pubkey"),
      async (err: unknown) => {
        // The first answer may have been lost and this one is about a repeat.
        if (!returned && !/already connected/i.test(messageOf(err))) throw err;
        try {
          return await withVisibleTimeout(signer.getPublicKey(), HELLO_TIMEOUT_MS, "");
        } catch {
          throw err;
        }
      },
    );

    // Approving on a web page takes as long as it takes.
    let openedAuthUrl!: () => void;
    const authUrlOpened = new Promise<"auth-url">((resolve) => {
      openedAuthUrl = () => resolve("auth-url");
    });
    this.onAuthUrl = (url) => {
      openedAuthUrl();
      onAuthUrl(url);
    };

    const approval = Promise.race([connected, askedAgain]);
    try {
      const first = await withVisibleTimeout(
        Promise.race([approval, authUrlOpened]),
        PAIRING_TIMEOUT_MS,
        "Signer approval",
      );
      const pubkey =
        first === "auth-url"
          ? await withVisibleTimeout(approval, 5 * PAIRING_TIMEOUT_MS, "Signer approval")
          : first;
      this.answered = true;
      return pubkey;
    } finally {
      settled = true;
      if (timer) clearTimeout(timer);
      stopListening();
      this.onAuthUrl = null;
    }
  }

  getPublicKey(): Promise<string> {
    return this.request((signer) => signer.getPublicKey());
  }

  signEvent(event: EventTemplate): Promise<VerifiedEvent> {
    return this.request((signer) => signer.signEvent(event));
  }

  /** Send a request to the paired signer. */
  request<T>(run: (signer: BunkerSigner) => Promise<T>): Promise<T> {
    return whileBusy(() => this.ask(run));
  }

  private async ask<T>(run: (signer: BunkerSigner) => Promise<T>): Promise<T> {
    const signer = await this.ready();
    if (this.introduceNext) {
      this.introduceNext = false;
      await this.introduce(signer).catch(() => {});
    }
    try {
      return await this.timed(run(signer));
    } catch (err) {
      const message = messageOf(err);
      if (message === SIGNER_SILENT) {
        // Some signers ignore an app until it says hello again.
        if (!this.answered) this.introduceNext = true;
        throw err;
      }
      const firstAnswer = !this.answered;
      if (!isUnknownApp(message)) {
        this.answered = true;
        throw err;
      }
      if (firstAnswer) {
        try {
          await this.introduce(signer);
        } catch {
          throw new Error(SIGNER_FORGOT);
        }
        return this.timed(run(signer));
      }
      throw /^no permission$/i.test(message.trim()) ? new Error(SIGNER_FORGOT) : err;
    }
  }

  private async timed<T>(promise: Promise<T>): Promise<T> {
    const result = await withVisibleTimeout(promise, REQUEST_TIMEOUT_MS, SIGNER_SILENT);
    this.answered = true;
    return result;
  }

  private introduce(signer: BunkerSigner): Promise<void> {
    this.introducing ??= withVisibleTimeout(
      this.sendConnect(signer, null),
      HELLO_TIMEOUT_MS,
      SIGNER_SILENT,
    ).finally(() => {
      this.introducing = null;
    });
    return this.introducing;
  }
}
