import { describe, expect, it } from "vitest";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { decrypt, encrypt, getConversationKey } from "nostr-tools/nip44";
import { Relay } from "nostr-tools/relay";
import { createNostrConnectURI } from "nostr-tools/nip46";
import { DummyNostrRelay } from "../helpers/dummyRelay";
import { RemoteSession, SIGNER_FORGOT, SIGNER_PERMISSIONS } from "../../src/nostr/remoteSigner";

const APP = { name: "Words With Zaps", url: "https://example.com", image: "" };

interface Request {
  id: string;
  method: string;
  params: string[];
  from: string;
  eventId: string;
}

/** A signer that follows Amber's rules (Nip46Admission.kt). */
class PretendAmber {
  readonly userKey = generateSecretKey();
  readonly key = generateSecretKey();
  readonly secret = "one-time-secret";
  readonly requests: Request[] = [];
  readonly paired = new Set<string>();
  /** Requests waiting for the person to approve. */
  readonly cards: Request[] = [];
  asleep = false;
  private seen = new Set<string>();
  private relay!: Relay;

  constructor(private url: string) {}

  get pubkey() {
    return getPublicKey(this.userKey);
  }

  get bunker() {
    return `bunker://${getPublicKey(this.key)}?relay=${encodeURIComponent(this.url)}&secret=${this.secret}`;
  }

  async start() {
    this.relay = await Relay.connect(this.url);
    this.relay.subscribe([{ kinds: [24133], "#p": [getPublicKey(this.key)] }], {
      onevent: (event) => {
        if (this.asleep || this.seen.has(event.id)) return;
        this.seen.add(event.id);
        const key = getConversationKey(this.key, event.pubkey);
        const request = JSON.parse(decrypt(event.content, key));
        this.handle({ ...request, from: event.pubkey, eventId: event.id });
      },
    });
  }

  stop() {
    this.relay?.close();
  }

  private handle(request: Request) {
    this.requests.push(request);
    if (request.method === "connect") {
      if (this.paired.has(request.from)) return this.answer(request, "ack");
      if (this.paired.size > 0) return this.answer(request, "", "already connected");
      if (request.params[1] !== this.secret) return this.answer(request, "", "invalid secret");
      this.cards.push(request);
      return;
    }
    if (!this.paired.has(request.from)) return this.answer(request, "", "no permission");
    if (request.method === "get_public_key") return this.answer(request, this.pubkey);
    if (request.method === "sign_event") {
      const signed = finalizeEvent(JSON.parse(request.params[0]), this.userKey);
      return this.answer(request, JSON.stringify(signed));
    }
  }

  approve() {
    const card = this.cards.shift()!;
    this.paired.add(card.from);
    return this.reply(card, "ack");
  }

  private answer(to: Request, result: string, error?: string) {
    // The relay may already be gone at the end of a test.
    this.reply(to, result, error).catch(() => {});
  }

  async reply(to: { id: string; from: string }, result: string, error?: string) {
    const relay = await Relay.connect(this.url);
    const content = encrypt(
      JSON.stringify({ id: to.id, result, error }),
      getConversationKey(this.key, to.from),
    );
    await relay.publish(
      finalizeEvent(
        { kind: 24133, created_at: Math.floor(Date.now() / 1000), tags: [["p", to.from]], content },
        this.key,
      ),
    );
    relay.close();
  }
}

async function until(check: () => boolean, ms = 6000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("Waited too long");
    await new Promise((r) => setTimeout(r, 20));
  }
}

const note = () => ({ kind: 1, created_at: 1_700_000_000, tags: [], content: "hi" });

async function setup(onTestFinished: (cleanup: () => Promise<void>) => void) {
  const relay = new DummyNostrRelay();
  const amber = new PretendAmber(await relay.start());
  await amber.start();
  const clientKey = generateSecretKey();
  const session = RemoteSession.forBunker(amber.bunker, clientKey);
  onTestFinished(async () => {
    session.close();
    amber.stop();
    await relay.close();
  });
  return { relay, amber, clientKey, session };
}

// Side by side: several of them wait for real reconnection delays.
describe.concurrent("remote signer session", () => {
  it("pairs, naming the app and what it signs", async ({ onTestFinished }) => {
    const { amber, session } = await setup(onTestFinished);
    const paired = session.pair(APP, () => {});
    await until(() => amber.cards.length === 1);
    const [, secret, perms, app] = amber.cards[0].params;
    expect(secret).toBe(amber.secret);
    expect(perms.split(",")).toEqual(SIGNER_PERMISSIONS);
    expect(JSON.parse(app)).toEqual(APP);
    await amber.approve();
    expect(await paired).toBe(amber.pubkey);
  });

  it("picks up an approval given while the connection was down", async ({ onTestFinished }) => {
    const { relay, amber, session } = await setup(onTestFinished);
    const paired = session.pair(APP, () => {});
    await until(() => amber.cards.length === 1);
    relay.freezeOpenConnections();
    amber.stop();
    await amber.start();
    await amber.approve();
    session.pool.wake();
    expect(await paired).toBe(amber.pubkey);
    expect(amber.requests.filter((r) => r.method === "connect")).toHaveLength(1);
  }, 12_000);

  it("finds out it was approved when the relay kept no answer", async ({ onTestFinished }) => {
    const { amber, session } = await setup(onTestFinished);
    const paired = session.pair(APP, () => {});
    await until(() => amber.cards.length === 1);
    // Approved, but the answer never arrives.
    amber.paired.add(amber.cards[0].from);
    session.pool.wake();
    expect(await paired).toBe(amber.pubkey);
    expect(amber.requests.filter((r) => r.method === "connect")).toHaveLength(1);
  }, 12_000);

  it("keeps waiting when it comes back before being approved", async ({ onTestFinished }) => {
    const { amber, session } = await setup(onTestFinished);
    const paired = session.pair(APP, () => {});
    await until(() => amber.cards.length === 1);
    session.pool.wake();
    await until(() => amber.requests.some((r) => r.method === "get_public_key"));
    await amber.approve();
    expect(await paired).toBe(amber.pubkey);
  }, 12_000);

  it("sends a request again when it went into a dead connection", async ({ onTestFinished }) => {
    const { relay, amber, clientKey, session } = await setup(onTestFinished);
    amber.paired.add(getPublicKey(clientKey));
    await session.getPublicKey();
    relay.freezeOpenConnections();
    amber.stop();
    await amber.start();
    const signed = await session.signEvent(note());
    expect(signed.pubkey).toBe(amber.pubkey);
    expect(amber.requests.filter((r) => r.method === "sign_event")).toHaveLength(1);
  }, 20_000);

  it("says so when the link was used by another app", async ({ onTestFinished }) => {
    const { amber, session } = await setup(onTestFinished);
    amber.paired.add("someone else");
    await expect(session.pair(APP, () => {})).rejects.toThrow("already connected");
  });

  it("signs in a session from earlier without connecting again", async ({ onTestFinished }) => {
    const { amber, clientKey, session } = await setup(onTestFinished);
    amber.paired.add(getPublicKey(clientKey));
    const signed = await session.signEvent(note());
    expect(signed.pubkey).toBe(amber.pubkey);
    expect(amber.requests.map((r) => r.method)).toEqual(["sign_event"]);
  });

  it("says when the signer has removed this app", async ({ onTestFinished }) => {
    const { amber, session } = await setup(onTestFinished);
    amber.paired.add("someone else");
    await expect(session.signEvent(note())).rejects.toThrow(SIGNER_FORGOT);
  });

  it("signs in to a relay that asks for it", async ({ onTestFinished }) => {
    const { amber, clientKey, session } = await setup(onTestFinished);
    session.close();
    amber.paired.add(getPublicKey(clientKey));
    const strict = new DummyNostrRelay();
    strict.requireAuth = true;
    const url = await strict.start();
    const other = RemoteSession.forBunker(
      `bunker://${getPublicKey(amber.key)}?relay=${encodeURIComponent(url)}`,
      clientKey,
    );
    other.getPublicKey().catch(() => {});
    await until(() => strict.events.length === 1);
    other.close();
    await strict.close();
  });

  it("pairs by QR code without asking the signer to change relays", async ({ onTestFinished }) => {
    const { relay, amber, clientKey, session } = await setup(onTestFinished);
    session.close();
    const uri = createNostrConnectURI({
      clientPubkey: getPublicKey(clientKey),
      relays: [relay.url],
      secret: "qr-secret",
      name: APP.name,
    });
    // Approved before the page is listening, as after switching apps.
    amber.paired.add(getPublicKey(clientKey));
    await amber.reply({ id: "x", from: getPublicKey(clientKey) }, "qr-secret");
    const qr = RemoteSession.forNostrConnect(uri, clientKey, new AbortController().signal);
    expect(await qr.getPublicKey()).toBe(amber.pubkey);
    qr.close();
    expect(amber.requests.map((r) => r.method)).toEqual(["get_public_key"]);
  });
});
