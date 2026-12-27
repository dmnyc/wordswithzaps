/**
 * Relay connections to a remote signer (NIP-46) that survive being dropped.
 *
 * nostr-tools' own pool gives up when its sockets close: every waiting request
 * fails at once. On a phone that is the normal case, because approving means
 * switching to the signer app, and the browser closes this page's sockets.
 *
 * This pool reconnects instead, sends again what no relay confirmed, and asks
 * for the answers that came while it was away. Sending again is safe: it is the
 * same event, and signers such as Amber ignore an event id they have seen.
 *
 * It has the two methods BunkerSigner uses, `subscribe` and `publish`.
 */
import {
  finalizeEvent,
  type Event,
  type EventTemplate,
  type VerifiedEvent,
} from "nostr-tools/pure";
import type { Filter } from "nostr-tools/filter";
import { Relay } from "nostr-tools/relay";
import { normalizeURL } from "nostr-tools/utils";
import { startVisibleTimer } from "../utils/visibleTimeout";

const RETRY_DELAYS_MS = [500, 2_000, 5_000, 10_000, 20_000, 30_000];
const CONNECT_TIMEOUT_MS = 8_000;
/** A connection that lasted this long was a good one: retry quickly again. */
const STABLE_MS = 10_000;
/** How long an open socket has to answer after the page was away. */
const CHECK_TIMEOUT_MS = 4_000;
/** Keep trying to deliver a request for this long (time on screen). */
const PUBLISH_TIMEOUT_MS = 20_000;
/** Relays keep signer messages for minutes at most. */
const MAX_LOOKBACK_S = 15 * 60;
/** Allowance for a signer whose clock is behind ours. */
const CLOCK_SKEW_S = 60;

interface SubscribeParams {
  onevent?: (event: Event) => void;
  onclose?: (reasons: unknown) => void;
  abort?: AbortSignal;
}

interface PoolSub {
  filter: Filter;
  /** Unix seconds; answers since then are asked for on every connection. */
  startedAt: number;
  onevent: (event: Event) => void;
  /** This relay won't serve the subscription. */
  onrefused: (reason: string) => void;
}

interface Outgoing {
  event: Event;
  resolve: (reason: string) => void;
  reject: (err: Error) => void;
  /** Already signed in and sent again once after "auth-required". */
  retriedAuth?: boolean;
}

/** Close a relay without nostr-tools writing CLOSE to the closed socket. */
function hangUp(relay: Relay): void {
  relay.openSubs.clear();
  relay.close();
}

/** One relay, reconnected for as long as the pool is open. */
class RelayLink {
  readonly url: string;
  private readonly signAuth: (event: EventTemplate) => VerifiedEvent;
  private readonly onRestored: () => void;
  private relay: Relay | null = null;
  private open = false;
  private everOpen = false;
  private openedAt = 0;
  private attempts = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;
  private readonly subs = new Map<PoolSub, { close: () => void } | null>();
  private readonly outbox = new Set<Outgoing>();

  constructor(
    url: string,
    signAuth: (event: EventTemplate) => VerifiedEvent,
    onRestored: () => void,
  ) {
    this.url = url;
    this.signAuth = signAuth;
    this.onRestored = onRestored;
  }

  addSub(sub: PoolSub): void {
    this.subs.set(sub, null);
    if (this.open && this.relay) this.openSub(this.relay, sub);
    else this.connect();
  }

  removeSub(sub: PoolSub): void {
    const live = this.subs.get(sub);
    this.subs.delete(sub);
    if (this.open) live?.close();
  }

  send(out: Outgoing): void {
    this.outbox.add(out);
    if (this.open && this.relay) this.deliver(this.relay, out);
    else this.connectNow();
  }

  cancel(out: Outgoing): void {
    this.outbox.delete(out);
  }

  /** The page is back on screen, or the network is back. */
  wake(): void {
    if (this.destroyed) return;
    const relay = this.relay;
    if (!relay) {
      this.connectNow();
      return;
    }
    if (!this.open) return;
    this.check(relay);
  }

  /**
   * An open socket can be dead. Asking again proves it isn't, and brings any
   * answers missed meanwhile. A dead one is replaced.
   */
  private check(relay: Relay, onAlive?: () => void): void {
    if (this.subs.size === 0) {
      onAlive?.();
      return;
    }
    let answered = false;
    const answer = () => {
      if (answered) return;
      answered = true;
      onAlive?.();
    };
    for (const sub of [...this.subs.keys()]) this.openSub(relay, sub, answer);
    setTimeout(() => {
      if (!answered && this.relay === relay) this.drop(relay);
    }, CHECK_TIMEOUT_MS);
  }

  destroy(): void {
    this.destroyed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.subs.clear();
    this.outbox.clear();
    const relay = this.relay;
    this.relay = null;
    this.open = false;
    if (relay) hangUp(relay);
  }

  private connectNow(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.connect();
  }

  private connect(): void {
    if (this.destroyed || this.relay || this.retryTimer) return;
    const relay = new Relay(this.url, { enablePing: true });
    this.relay = relay;
    relay.onauth = async (event) => this.signAuth(event);
    relay.onclose = () => this.lost(relay);
    relay.connect({ timeout: CONNECT_TIMEOUT_MS }).then(
      () => {
        if (this.relay !== relay) return;
        this.open = true;
        this.openedAt = Date.now();
        for (const sub of [...this.subs.keys()]) this.openSub(relay, sub);
        for (const out of this.outbox) this.deliver(relay, out);
        if (this.everOpen) this.onRestored();
        this.everOpen = true;
      },
      () => this.lost(relay),
    );
  }

  private drop(relay: Relay): void {
    this.lost(relay);
    hangUp(relay);
  }

  private lost(relay: Relay): void {
    if (this.relay !== relay) return;
    if (this.open && Date.now() - this.openedAt > STABLE_MS) this.attempts = 0;
    this.relay = null;
    this.open = false;
    if (this.destroyed) return;
    const delay = RETRY_DELAYS_MS[Math.min(this.attempts, RETRY_DELAYS_MS.length - 1)];
    this.attempts++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, delay);
  }

  private openSub(
    relay: Relay,
    sub: PoolSub,
    onAnswer?: () => void,
    afterAuth = false,
  ): void {
    const now = Math.floor(Date.now() / 1000);
    const { limit: _limit, ...base } = sub.filter;
    const previous = this.subs.get(sub);
    let replaced = false;
    const live = relay.subscribe(
      [
        // New answers, whatever the signer's clock says.
        { ...base, limit: 0 },
        // Answers sent while we were away, on relays that keep them.
        { ...base, since: Math.max(sub.startedAt, now - MAX_LOOKBACK_S) - CLOCK_SKEW_S },
      ],
      {
        onevent: (event) => {
          onAnswer?.();
          sub.onevent(event);
        },
        oneose: onAnswer,
        // Longer than we wait, so only the relay itself can end the wait.
        eoseTimeout: CHECK_TIMEOUT_MS * 4,
        onclose: (reason) => {
          if (replaced || this.relay !== relay || !this.subs.has(sub)) return;
          onAnswer?.();
          if (reason.startsWith("auth-required") && !afterAuth) {
            relay.auth(async (event) => this.signAuth(event)).then(
              () => {
                if (this.relay === relay && this.subs.has(sub)) {
                  this.openSub(relay, sub, undefined, true);
                }
              },
              () => this.refuse(sub, reason),
            );
          } else if (/^(auth-required|restricted|blocked)/.test(reason)) {
            this.refuse(sub, reason);
          } else {
            this.drop(relay);
          }
        },
      },
    );
    this.subs.set(sub, {
      close: () => {
        replaced = true;
        live.close();
      },
    });
    previous?.close();
  }

  private refuse(sub: PoolSub, reason: string): void {
    this.subs.delete(sub);
    sub.onrefused(reason);
  }

  private deliver(relay: Relay, out: Outgoing): void {
    relay.publish(out.event).then(
      (reason) => {
        if (this.outbox.delete(out)) out.resolve(reason);
      },
      (err: unknown) => {
        // Dropped before the relay confirmed: goes out again on reconnect.
        if (this.relay !== relay || !this.outbox.has(out)) return;
        const message = err instanceof Error ? err.message : String(err);
        if (message.startsWith("auth-required") && !out.retriedAuth) {
          out.retriedAuth = true;
          relay.auth(async (event) => this.signAuth(event)).then(
            () => {
              if (this.relay === relay && this.outbox.has(out)) this.deliver(relay, out);
            },
            () => {
              if (this.outbox.delete(out)) out.reject(new Error(message));
            },
          );
          return;
        }
        if (message === "publish timed out") {
          // Some relays don't confirm signer messages: fine, if it's alive.
          this.check(relay, () => {
            if (this.outbox.delete(out)) out.resolve("");
          });
          return;
        }
        this.outbox.delete(out);
        out.reject(new Error(message));
      },
    );
  }
}

export class BunkerPool {
  private readonly links = new Map<string, RelayLink>();
  private readonly closers = new Set<() => void>();
  private readonly returnListeners = new Set<() => void>();
  private readonly signAuth: (event: EventTemplate) => VerifiedEvent;
  private destroyed = false;

  /** `clientKey` is this app's key with the signer, used to sign in to relays that ask. */
  constructor(clientKey: Uint8Array) {
    this.signAuth = (event) => finalizeEvent(event, clientKey);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.handleVisibility);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.wake);
      window.addEventListener("pageshow", this.wake);
    }
  }

  /** Called when the page comes back or a dropped relay is connected again. */
  onReturn(listener: () => void): () => void {
    this.returnListeners.add(listener);
    return () => this.returnListeners.delete(listener);
  }

  subscribe(
    relays: string[],
    filter: Filter,
    params: SubscribeParams,
  ): { close: (reason?: string) => Promise<void> } {
    const links = this.linksFor(relays);
    const seen = new Set<string>();
    let refused = 0;
    let closed = false;

    const sub: PoolSub = {
      filter,
      startedAt: Math.floor(Date.now() / 1000),
      onevent: (event) => {
        if (closed || seen.has(event.id)) return;
        seen.add(event.id);
        params.onevent?.(event);
      },
      onrefused: (reason) => {
        refused++;
        if (refused === links.length) finish(reason);
      },
    };
    const finish = (reason: string) => {
      if (closed) return;
      closed = true;
      this.closers.delete(finishByUs);
      links.forEach((link) => link.removeSub(sub));
      params.onclose?.(reason);
    };
    const finishByUs = () => finish("closed by caller");
    this.closers.add(finishByUs);
    params.abort?.addEventListener("abort", () => finish("aborted"), { once: true });

    links.forEach((link) => link.addSub(sub));
    if (links.length === 0) queueMicrotask(() => finish("no usable relays"));

    return {
      // Never synchronous: BunkerSigner closes from inside its own callback.
      close: async (reason) => {
        await Promise.resolve();
        finish(reason ?? "closed by caller");
      },
    };
  }

  publish(relays: string[], event: Event): Promise<string>[] {
    return this.linksFor(relays).map(
      (link) =>
        new Promise<string>((resolve, reject) => {
          const out: Outgoing = {
            event,
            resolve: (reason) => {
              stop();
              resolve(reason);
            },
            reject: (err) => {
              stop();
              reject(err);
            },
          };
          const stop = startVisibleTimer(PUBLISH_TIMEOUT_MS, () => {
            link.cancel(out);
            reject(new Error(`could not reach ${link.url}`));
          });
          link.send(out);
        }),
    );
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleVisibility);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.wake);
      window.removeEventListener("pageshow", this.wake);
    }
    this.links.forEach((link) => link.destroy());
    [...this.closers].forEach((close) => close());
    this.links.clear();
    this.returnListeners.clear();
  }

  /** Reconnect now instead of at the next retry, and fetch missed answers. */
  readonly wake = (): void => {
    this.links.forEach((link) => link.wake());
    this.announceReturn();
  };

  private readonly handleVisibility = (): void => {
    if (document.visibilityState === "visible") this.wake();
  };

  private announceReturn(): void {
    [...this.returnListeners].forEach((listener) => listener());
  }

  private linksFor(relays: string[]): RelayLink[] {
    if (this.destroyed) return [];
    const out = new Set<RelayLink>();
    for (const relay of relays) {
      let url: string;
      try {
        url = normalizeURL(relay);
      } catch {
        continue;
      }
      let link = this.links.get(url);
      if (!link) {
        link = new RelayLink(url, this.signAuth, () => this.announceReturn());
        this.links.set(url, link);
      }
      out.add(link);
    }
    return [...out];
  }
}
