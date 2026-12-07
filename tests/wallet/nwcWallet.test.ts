import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import {
  SimplePool,
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  nip04,
  nip19,
  nip44,
  type Event as NostrEvent,
} from "nostr-tools";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import { DummyNostrRelay } from "../helpers/dummyRelay";

const { dummyRelays } = vi.hoisted(() => ({
  dummyRelays: [] as string[],
}));

vi.mock("../../src/types/nostr", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/types/nostr")>();
  return {
    ...actual,
    DEFAULT_RELAYS: dummyRelays,
    METADATA_RELAYS: dummyRelays,
  };
});

import {
  parseNwcUri,
  isValidNwcUri,
  normalizeNwcUriKey,
  formatNwcWalletLabel,
  disconnectNwcWallet,
  getNwcBalance,
  payNwcInvoice,
  makeNwcInvoice,
  listNwcTransactions,
  getNwcState,
  isNwcConnected,
  saveNwcUri,
  loadNwcUri,
  hasNwcUri,
  deleteNwcUri,
  clearAllNwcWallets,
  WWZ_NWC_BACKUP_DTAG,
  NWC_BACKUP_EVENT_KIND,
  isTombstoneNwcEvent,
  detectNwcBackupEncryption,
  selectLiveNwcBackupEvents,
  decodeNwcBackupPlaintext,
  backupNwcToNostr,
  listNwcBackups,
  checkOwnNwcBackupStatus,
  deleteNwcBackupFromNostr,
} from "../../src/wallet/nwc";
import {
  connectNwc,
  disconnectWallet,
  suspendWalletSession,
  restoreWalletForUser,
  getWalletPreference,
  getWalletStoreState,
} from "../../src/wallet/walletManager";
import { clearAllWallets } from "../../src/wallet/walletStore";
import { WalletKind } from "../../src/types/wallet";
import {
  connectWithPrivateKey,
  disconnect as disconnectNostr,
  ensureNDK,
  initializeNDK,
} from "../../src/nostr/client";

const VALID_WALLET_SK = generateSecretKey();
const VALID_WALLET_PK = getPublicKey(VALID_WALLET_SK);
const VALID_CLIENT_SK = generateSecretKey();
const VALID_CLIENT_SECRET_HEX = bytesToHex(VALID_CLIENT_SK);

function makeTestUri(
  relay = "wss://relay.getalby.com/v1",
  extra = "",
  pk = VALID_WALLET_PK,
  secret = VALID_CLIENT_SECRET_HEX,
): string {
  return `nostr+walletconnect://${pk}?relay=${encodeURIComponent(relay)}&secret=${secret}${extra}`;
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe("NWC URI parsing & validation", () => {
  it("parses standard nostr+walletconnect URI with lud16", () => {
    const uri = makeTestUri(
      "wss://relay.getalby.com/v1/",
      "&lud16=alice%40getalby.com",
    );
    const parsed = parseNwcUri(uri);
    expect(parsed).not.toBeNull();
    expect(parsed!.walletPubkey).toBe(VALID_WALLET_PK);
    expect(parsed!.secretHex).toBe(VALID_CLIENT_SECRET_HEX);
    expect(parsed!.relays).toEqual(["wss://relay.getalby.com/v1"]);
    expect(parsed!.lud16).toBe("alice@getalby.com");
    expect(formatNwcWalletLabel(parsed!)).toBe("alice@getalby.com");
    expect(formatNwcWalletLabel(parsed!, "My Alby Hub")).toBe("My Alby Hub");
  });

  it("supports nostrwalletconnect:// scheme, npub/nsec keys, multiple relays, and copy-paste newlines", () => {
    const npub = nip19.npubEncode(VALID_WALLET_PK);
    const nsec = nip19.nsecEncode(VALID_CLIENT_SK);
    const uri = `  NOSTRWALLETCONNECT://${npub}?relay=wss://r1.example.com&relay=wss://r2.example.com&relay=wss://r1.example.com/\n&secret=${nsec}  `;
    const parsed = parseNwcUri(uri);
    expect(parsed).not.toBeNull();
    expect(parsed!.walletPubkey).toBe(VALID_WALLET_PK);
    expect(parsed!.secretHex).toBe(VALID_CLIENT_SECRET_HEX);
    expect(parsed!.relays).toEqual([
      "wss://r1.example.com",
      "wss://r2.example.com",
    ]);
    expect(formatNwcWalletLabel(parsed!)).toBe("r1.example.com");
  });

  it("rejects malformed or incomplete NWC URIs", () => {
    expect(isValidNwcUri("")).toBe(false);
    expect(isValidNwcUri("https://example.com")).toBe(false);
    expect(isValidNwcUri(`nostr+walletconnect://${VALID_WALLET_PK}?relay=wss://r.example.com`)).toBe(false);
    expect(isValidNwcUri(`nostr+walletconnect://${VALID_WALLET_PK}?secret=${VALID_CLIENT_SECRET_HEX}`)).toBe(false);
    expect(isValidNwcUri(`nostr+walletconnect://not-a-pubkey?relay=wss://r.example.com&secret=${VALID_CLIENT_SECRET_HEX}`)).toBe(false);
    expect(isValidNwcUri(`nostr+walletconnect://${VALID_WALLET_PK}?relay=https://not-ws.example.com&secret=${VALID_CLIENT_SECRET_HEX}`)).toBe(false);
  });

  it("normalizes equivalent NWC URIs to the same deduplication key", () => {
    const u1 = `nostr+walletconnect://${VALID_WALLET_PK}?relay=wss://r.example.com&secret=${VALID_CLIENT_SECRET_HEX}`;
    const u2 = `nostr+walletconnect://${VALID_WALLET_PK}?secret=${VALID_CLIENT_SECRET_HEX}&relay=wss://r.example.com/&lud16=bob@coinos.io`;
    expect(normalizeNwcUriKey(u1)).toBe(normalizeNwcUriKey(u2));
  });
});

describe("Cross-app NWC backup plaintext decoding", () => {
  it("decodes bare URI format (Words With Zaps, Sidecar, zap.cooking, Wisp)", () => {
    const uri = makeTestUri("wss://relay.coinos.io", "&lud16=dan@coinos.io");
    const decoded = decodeNwcBackupPlaintext(`  ${uri}  `);
    expect(decoded).toHaveLength(1);
    expect(decoded[0].uri).toBe(uri);
    expect(decoded[0].isDefault).toBe(true);
  });

  it("decodes Amethyst multi-wallet JSON envelope and orders defaultId first", () => {
    const sk2 = generateSecretKey();
    const pk2 = getPublicKey(sk2);
    const sec2 = bytesToHex(generateSecretKey());

    const uri1 = makeTestUri("wss://relay.alby.com");
    const uri2 = makeTestUri("wss://relay.primal.net", "&lud16=dan@primal.net", pk2, sec2);

    const amethystEnvelope = JSON.stringify({
      v: 1,
      wallets: [
        { id: "w-secondary", name: "Alby Hub", uri: uri1 },
        { id: "w-invalid", name: "Broken", uri: "not-a-valid-uri" },
        { id: "w-primary", name: "Primal Wallet", uri: uri2 },
      ],
      defaultId: "w-primary",
    });

    const decoded = decodeNwcBackupPlaintext(amethystEnvelope);
    expect(decoded).toHaveLength(2);
    expect(decoded[0]).toEqual({
      uri: uri2,
      name: "Primal Wallet",
      isDefault: true,
    });
    expect(decoded[1]).toEqual({
      uri: uri1,
      name: "Alby Hub",
      isDefault: false,
    });
  });

  it("returns empty array for invalid or empty plaintext", () => {
    expect(decodeNwcBackupPlaintext("")).toEqual([]);
    expect(decodeNwcBackupPlaintext("{}")).toEqual([]);
    expect(decodeNwcBackupPlaintext("not a wallet")).toEqual([]);
  });
});

describe("NIP-78 replaceable event & tombstone resolution", () => {
  it("detects tombstones via empty content or deleted tag", () => {
    expect(isTombstoneNwcEvent({ content: "", tags: [["d", WWZ_NWC_BACKUP_DTAG]] })).toBe(true);
    expect(isTombstoneNwcEvent({ content: "   ", tags: [["d", WWZ_NWC_BACKUP_DTAG]] })).toBe(true);
    expect(
      isTombstoneNwcEvent({
        content: "ciphertext",
        tags: [["d", WWZ_NWC_BACKUP_DTAG], ["deleted", "true"]],
      }),
    ).toBe(true);
    expect(
      isTombstoneNwcEvent({
        content: "ciphertext",
        tags: [["d", WWZ_NWC_BACKUP_DTAG], ["encryption", "nip44"]],
      }),
    ).toBe(false);
  });

  it("detects encryption scheme from tag or ?iv= heuristic", () => {
    expect(
      detectNwcBackupEncryption({
        content: "abc",
        tags: [["encryption", "nip44"]],
      }),
    ).toBe("nip44");
    expect(
      detectNwcBackupEncryption({
        content: "abc",
        tags: [["encryption", "nip04"]],
      }),
    ).toBe("nip04");
    expect(
      detectNwcBackupEncryption({
        content: "ciphertext?iv=base64iv==",
        tags: [],
      }),
    ).toBe("nip04");
    expect(
      detectNwcBackupEncryption({
        content: "nip44payloadwithoutiv",
        tags: [],
      }),
    ).toBe("nip44");
  });

  it("selects newest live events per d-tag, lets tombstones win ties, and ignores unrelated d-tags", () => {
    const events = [
      // Unrelated NIP-78 event should be ignored
      { id: "other", created_at: 500, content: "x", tags: [["d", "spark-wallet-backup"]] },
      // Sidecar: live at 100, tombstoned at SAME second 100 -> tombstone wins!
      { id: "sc-live", created_at: 100, content: "enc1", tags: [["d", "sidecar:nwc-backup"]] },
      { id: "sc-del", created_at: 100, content: "", tags: [["d", "sidecar:nwc-backup"], ["deleted", "true"]] },
      // zap.cooking: tombstoned at 150, then re-created live at 250 -> live wins!
      { id: "zc-del", created_at: 150, content: "", tags: [["d", "zapcooking-nwc-backup"], ["deleted", "true"]] },
      { id: "zc-live", created_at: 250, content: "enc2", tags: [["d", "zapcooking-nwc-backup"]] },
      // Amethyst: live at 300 (newest overall)
      { id: "am-live", created_at: 300, content: "enc3", tags: [["d", "amethyst-nwc-backup"]] },
    ];

    const live = selectLiveNwcBackupEvents(events);
    expect(live.map((e) => e.dTag)).toEqual([
      "amethyst-nwc-backup",
      "zapcooking-nwc-backup",
    ]);
    expect(live[0].event.id).toBe("am-live");
    expect(live[1].event.id).toBe("zc-live");
  });
});

describe("Cross-app NWC backup/restore & NIP-47 client against DummyNostrRelay", () => {
  let relay: DummyNostrRelay;
  let userSk: Uint8Array;
  let userHexSk: string;
  let userPubkey: string;

  beforeAll(async () => {
    vi.stubGlobal("localStorage", createMemoryStorage());
    relay = new DummyNostrRelay();
    const relayUrl = await relay.start();
    dummyRelays.splice(0, dummyRelays.length, relayUrl);
    await initializeNDK({ relays: [relayUrl], autoConnect: true });
    await ensureNDK();

    userSk = generateSecretKey();
    userHexSk = bytesToHex(userSk);
    userPubkey = getPublicKey(userSk);
  }, 15000);

  afterAll(async () => {
    disconnectNwcWallet();
    disconnectNostr();
    await relay.close();
    vi.unstubAllGlobals();
  });

  beforeEach(async () => {
    relay.clear();
    localStorage.clear();
    clearAllWallets();
    clearAllNwcWallets();
    disconnectNwcWallet();
    await connectWithPrivateKey(userHexSk);
  });

  afterEach(() => {
    disconnectNwcWallet();
  });

  it("backs up to wordswithzaps-nwc-backup (NIP-44), restores Sidecar/zap.cooking/Amethyst/Wisp backups, deduplicates, and deletes only own tag", async () => {
    const convKey = nip44.v2.utils.getConversationKey(userSk, userPubkey);

    // 1. User backs up their WWZ NWC wallet
    const wwzUri = makeTestUri(
      "wss://relay.wwz.example",
      "&lud16=player@getalby.com",
    );
    await backupNwcToNostr(userPubkey, wwzUri);

    const publishedWwz = relay.events.find(
      (e) =>
        e.kind === NWC_BACKUP_EVENT_KIND &&
        e.tags.some((t) => t[0] === "d" && t[1] === WWZ_NWC_BACKUP_DTAG),
    );
    expect(publishedWwz).toBeDefined();
    expect(publishedWwz!.tags).toContainEqual(["encryption", "nip44"]);
    expect(publishedWwz!.tags).toContainEqual(["client", "wordswithzaps"]);
    // Verify other apps can decrypt our NIP-44 bare URI directly
    expect(nip44.v2.decrypt(publishedWwz!.content, convKey)).toBe(wwzUri);

    const ownStatus = await checkOwnNwcBackupStatus(userPubkey);
    expect(ownStatus.exists).toBe(true);

    // 2. Plant compatible backups from Sidecar, zap.cooking (legacy NIP-04), Amethyst (JSON multi-wallet), and Wisp (duplicate of Sidecar)
    const sidecarPk = getPublicKey(generateSecretKey());
    const sidecarSecret = bytesToHex(generateSecretKey());
    const sidecarUri = makeTestUri(
      "wss://relay.sidecar.example",
      "&lud16=dan@sidecar.example",
      sidecarPk,
      sidecarSecret,
    );

    const zcPk = getPublicKey(generateSecretKey());
    const zcSecret = bytesToHex(generateSecretKey());
    const zapCookingUri = makeTestUri(
      "wss://relay.zapcooking.example",
      "&lud16=chef@zap.cooking",
      zcPk,
      zcSecret,
    );

    const amPk = getPublicKey(generateSecretKey());
    const amSecret = bytesToHex(generateSecretKey());
    const amethystPrimaryUri = makeTestUri(
      "wss://relay.amethyst.example",
      "&lud16=amethyst@primal.net",
      amPk,
      amSecret,
    );
    const amethystEnvelope = JSON.stringify({
      v: 1,
      wallets: [
        { id: "secondary", name: "Sidecar Copy", uri: sidecarUri },
        { id: "primary", name: "Amethyst Main", uri: amethystPrimaryUri },
      ],
      defaultId: "primary",
    });

    const baseTs = Math.floor(Date.now() / 1000) + 10;

    // Sidecar backup (NIP-44 bare URI)
    relay.events.push(
      finalizeEvent(
        {
          kind: NWC_BACKUP_EVENT_KIND,
          created_at: baseTs + 30,
          tags: [
            ["d", "sidecar:nwc-backup"],
            ["encryption", "nip44"],
          ],
          content: nip44.v2.encrypt(sidecarUri, convKey),
        },
        userSk,
      ),
    );

    // Wisp backup (same NWC connection as Sidecar, older timestamp -> should deduplicate into alsoInApps!)
    relay.events.push(
      finalizeEvent(
        {
          kind: NWC_BACKUP_EVENT_KIND,
          created_at: baseTs + 10,
          tags: [
            ["d", "nwc-wallet-backup"],
            ["encryption", "nip44"],
          ],
          content: nip44.v2.encrypt(sidecarUri, convKey),
        },
        userSk,
      ),
    );

    // zap.cooking legacy NIP-04 backup (bare URI)
    relay.events.push(
      finalizeEvent(
        {
          kind: NWC_BACKUP_EVENT_KIND,
          created_at: baseTs + 20,
          tags: [
            ["d", "zapcooking-nwc-backup"],
            ["encryption", "nip04"],
          ],
          content: await nip04.encrypt(userSk, userPubkey, zapCookingUri),
        },
        userSk,
      ),
    );

    // Amethyst multi-wallet JSON envelope (NIP-44)
    relay.events.push(
      finalizeEvent(
        {
          kind: NWC_BACKUP_EVENT_KIND,
          created_at: baseTs + 40,
          tags: [
            ["d", "amethyst-nwc-backup"],
            ["encryption", "nip44"],
          ],
          content: nip44.v2.encrypt(amethystEnvelope, convKey),
        },
        userSk,
      ),
    );

    const discovered = await listNwcBackups(userPubkey);
    // 4 distinct NWC wallets (Amethyst Main, Sidecar/Wisp/Amethyst-secondary deduped, zap.cooking, WWZ)
    expect(discovered).toHaveLength(4);

    const amItem = discovered.find((b) => b.uri === amethystPrimaryUri);
    expect(amItem).toBeDefined();
    expect(amItem!.sourceApp).toBe("Amethyst");
    expect(amItem!.walletName).toBe("Amethyst Main");

    const scItem = discovered.find((b) => b.uri === sidecarUri);
    expect(scItem).toBeDefined();
    // Present in Amethyst (baseTs+40), Sidecar (baseTs+30), and Wisp (baseTs+10) -> deduped cleanly!
    expect(scItem!.alsoInApps).toContain("Sidecar");
    expect(scItem!.alsoInApps).toContain("Wisp");

    const zcItem = discovered.find((b) => b.uri === zapCookingUri);
    expect(zcItem).toBeDefined();
    expect(zcItem!.sourceApp).toBe("zap.cooking");
    expect(zcItem!.encryptionMethod).toBe("nip04");
    expect(zcItem!.lud16).toBe("chef@zap.cooking");

    const wwzItem = discovered.find((b) => b.uri === wwzUri);
    expect(wwzItem).toBeDefined();
    expect(wwzItem!.sourceApp).toBe("Words With Zaps");
    expect(wwzItem!.isOwnBackup).toBe(true);

    // 3. Delete Words With Zaps' backup -> MUST NOT delete Sidecar, zap.cooking, or Amethyst!
    await deleteNwcBackupFromNostr(userPubkey);

    const statusAfterDelete = await checkOwnNwcBackupStatus(userPubkey);
    expect(statusAfterDelete.exists).toBe(false);

    // Verify courtesy kind:5 deletion was published for WWZ tag
    const kind5 = relay.events.find((e) => e.kind === 5);
    expect(kind5).toBeDefined();
    expect(kind5!.tags).toContainEqual([
      "a",
      `${NWC_BACKUP_EVENT_KIND}:${userPubkey}:${WWZ_NWC_BACKUP_DTAG}`,
    ]);

    const remaining = await listNwcBackups(userPubkey);
    expect(remaining.some((b) => b.uri === wwzUri)).toBe(false);
    expect(remaining.some((b) => b.uri === amethystPrimaryUri)).toBe(true);
    expect(remaining.some((b) => b.uri === sidecarUri)).toBe(true);
    expect(remaining.some((b) => b.uri === zapCookingUri)).toBe(true);
  });

  it("communicates end-to-end with a NIP-47 wallet service (nip44_v2) and auto-restores across logout/login", async () => {
    const serviceSk = generateSecretKey();
    const servicePubkey = getPublicKey(serviceSk);
    const clientSk = generateSecretKey();
    const clientSecretHex = bytesToHex(clientSk);
    const clientPubkey = getPublicKey(clientSk);

    const nwcUri = `nostr+walletconnect://${servicePubkey}?relay=${encodeURIComponent(relay.url)}&secret=${clientSecretHex}&lud16=zapper@alby.test`;

    // Publish wallet service kind:13194 info event advertising nip44_v2 + full methods
    relay.events.push(
      finalizeEvent(
        {
          kind: 13194,
          created_at: Math.floor(Date.now() / 1000),
          tags: [["encryption", "nip44_v2 nip04"]],
          content:
            "get_info get_balance pay_invoice make_invoice list_transactions",
        },
        serviceSk,
      ),
    );

    // Spin up an in-process NIP-47 wallet service responder connected to DummyNostrRelay
    const servicePool = new SimplePool();
    let balanceMsats = 42_000_000; // 42,000 sats
    const sub = servicePool.subscribeMany(
      [relay.url],
      { kinds: [23194], "#p": [servicePubkey] },
      {
        onevent: (reqEvent: NostrEvent) => {
          void (async () => {
            const convKey = nip44.v2.utils.getConversationKey(
              serviceSk,
              reqEvent.pubkey,
            );
            const useNip44 =
              reqEvent.tags.some(
                (t) => t[0] === "encryption" && t[1] === "nip44_v2",
              ) && !reqEvent.content.includes("?iv=");
            const plaintext = useNip44
              ? nip44.v2.decrypt(reqEvent.content, convKey)
              : await nip04.decrypt(serviceSk, reqEvent.pubkey, reqEvent.content);
            const req = JSON.parse(plaintext) as {
              method: string;
              params?: Record<string, unknown>;
            };

            let result: Record<string, unknown> = {};
            if (req.method === "get_info") {
              result = {
                alias: "Dummy Alby Hub",
                methods: [
                  "get_info",
                  "get_balance",
                  "pay_invoice",
                  "make_invoice",
                  "list_transactions",
                ],
                lud16: "zapper@alby.test",
              };
            } else if (req.method === "get_balance") {
              result = { balance: balanceMsats };
            } else if (req.method === "make_invoice") {
              result = {
                invoice: "lnbc100n1dummyinvoice",
                payment_hash: "deadbeef1234",
              };
            } else if (req.method === "pay_invoice") {
              balanceMsats -= 100_000; // 100 sats
              result = { preimage: "cafebabe9999" };
            } else if (req.method === "list_transactions") {
              result = {
                transactions: [
                  {
                    type: "incoming",
                    state: "settled",
                    payment_hash: "tx-hash-1",
                    amount: 21_000,
                    fees_paid: 0,
                    description: "Nice word!",
                    created_at: 1700000000,
                    settled_at: 1700000005,
                  },
                ],
                total_count: 1,
              };
            }

            const respJson = JSON.stringify({
              result_type: req.method,
              result,
            });
            const encryptedResp = useNip44
              ? nip44.v2.encrypt(respJson, convKey)
              : await nip04.encrypt(serviceSk, reqEvent.pubkey, respJson);

            const respTags: string[][] = [
              ["p", reqEvent.pubkey],
              ["e", reqEvent.id],
            ];
            if (useNip44) {
              respTags.push(["encryption", "nip44_v2"]);
            }

            const respEvent = finalizeEvent(
              {
                kind: 23195,
                created_at: Math.floor(Date.now() / 1000),
                tags: respTags,
                content: encryptedResp,
              },
              serviceSk,
            );
            await Promise.allSettled(servicePool.publish([relay.url], respEvent));
          })();
        },
      },
    );

    try {
      // 1. Connect via WalletManager.connectNwc
      const connectResult = await connectNwc(nwcUri);
      expect(connectResult.success).toBe(true);
      expect(connectResult.wallet?.kind).toBe(WalletKind.NWC);
      expect(connectResult.wallet?.name).toBe("Dummy Alby Hub");
      expect(isNwcConnected()).toBe(true);
      expect(getNwcState().encryption).toBe("nip44_v2");
      expect(getNwcState().balance).toBe(42000);
      expect(getNwcState().capabilities).toEqual({
        pay: true,
        balance: true,
        receive: true,
        history: true,
      });
      expect(getWalletPreference(userPubkey)).toBe("nwc");
      expect(hasNwcUri(userPubkey)).toBe(true);

      // Verify stored URI is NIP-44 encrypted in localStorage
      const rawStored = localStorage.getItem(`wwz_nwc_wallet_${userPubkey}`);
      expect(rawStored).toContain('"version":2');
      expect(rawStored).not.toContain(clientSecretHex);
      expect(await loadNwcUri(userPubkey)).toBe(nwcUri);

      // 2. Make invoice, pay invoice, check balance, list transactions
      const inv = await makeNwcInvoice(10, "Game wager");
      expect(inv.invoice).toBe("lnbc100n1dummyinvoice");
      expect(inv.paymentHash).toBe("deadbeef1234");

      const paid = await payNwcInvoice("lnbc100n1payme");
      expect(paid.preimage).toBe("cafebabe9999");
      expect(await getNwcBalance()).toBe(41900);

      const history = await listNwcTransactions({ limit: 10, offset: 0 });
      expect(history.transactions).toHaveLength(1);
      expect(history.transactions[0].amountSats).toBe(21);
      expect(history.transactions[0].description).toBe("Nice word!");
      expect(history.hasMore).toBe(false);

      // 3. Suspend session (logout) -> auto-restore on re-login
      await suspendWalletSession(userPubkey);
      expect(isNwcConnected()).toBe(false);
      expect(getWalletStoreState().wallets).toHaveLength(0);
      expect(hasNwcUri(userPubkey)).toBe(true); // preserved for same-user re-login

      const restored = await restoreWalletForUser(userPubkey);
      expect(restored).toBe(true);
      expect(isNwcConnected()).toBe(true);
      expect(getWalletStoreState().activeWallet?.kind).toBe(WalletKind.NWC);
      expect(getWalletStoreState().balance).toBe(41900);

      // 4. Explicit disconnect -> clears browser storage & sets pref "none"
      await disconnectWallet(undefined, { clearFromBrowser: true });
      expect(isNwcConnected()).toBe(false);
      expect(hasNwcUri(userPubkey)).toBe(false);
      expect(getWalletPreference(userPubkey)).toBe("none");

      const restoredAfterDisconnect = await restoreWalletForUser(userPubkey);
      expect(restoredAfterDisconnect).toBe(false);
    } finally {
      sub.close();
      servicePool.close([relay.url]);
      expect(clientPubkey).toHaveLength(64);
      expect(hexToBytes(clientSecretHex)).toHaveLength(32);
      await saveNwcUri(userPubkey, nwcUri);
      deleteNwcUri(userPubkey);
    }
  });
});
