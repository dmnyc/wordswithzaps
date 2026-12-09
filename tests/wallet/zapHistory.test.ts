import { describe, it, expect, beforeEach } from "vitest";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import {
  extractBolt11PaymentHash,
  extractBolt11AmountSats,
  paymentHashFromPreimage,
  paymentHashOf,
  sanitizeDescription,
  parseZapReceipt,
  matchZapReceiptsToTransactions,
  recordOutgoingZap,
  applyLocalZapMetadata,
  formatWalletCounterparty,
  type ParsedZapReceipt,
} from "../../src/wallet/zapHistory";
import type { Transaction } from "../../src/types/wallet";

const BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

/** Build a syntactically valid BOLT11 string carrying a specific 32-byte payment_hash in tag `p`. */
function buildTestBolt11(amountPart: string, paymentHashHex: string): string {
  const bytes = hexToBytes(paymentHashHex);
  const words: number[] = [];
  // 7-word (35-bit) timestamp
  for (let i = 0; i < 7; i++) words.push(0);
  // Tag 1 = `p`, length = 52 (52 * 5 = 260 bits -> 32 bytes + 4 zero pad bits)
  words.push(1, (52 >> 5) & 31, 52 & 31);
  let acc = 0;
  let bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((acc >> bits) & 31);
    }
  }
  if (bits > 0) {
    words.push((acc << (5 - bits)) & 31);
  }
  // 104-word signature + 6-word checksum placeholder
  for (let i = 0; i < 110; i++) words.push(0);
  return `lnbc${amountPart}1${words.map((w) => BECH32_CHARSET[w]).join("")}`;
}

const MY_PK = "a".repeat(64);
const ALICE_PK = "b".repeat(64);
const BOB_PK = "c".repeat(64);
const PREIMAGE_1 = "11".repeat(32);
const HASH_1 = bytesToHex(sha256(hexToBytes(PREIMAGE_1)));
const PREIMAGE_2 = "22".repeat(32);
const HASH_2 = bytesToHex(sha256(hexToBytes(PREIMAGE_2)));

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

describe("zapHistory BOLT11 & hash utilities", () => {
  it("extracts 32-byte payment_hash from BOLT11 invoice p-tag", () => {
    const inv = buildTestBolt11("210n", HASH_1);
    expect(extractBolt11PaymentHash(inv)).toBe(HASH_1);
    expect(extractBolt11PaymentHash(`LIGHTNING:${inv.toUpperCase()}`)).toBe(
      HASH_1,
    );
  });

  it("returns undefined for malformed BOLT11 strings", () => {
    expect(extractBolt11PaymentHash(undefined)).toBeUndefined();
    expect(extractBolt11PaymentHash("lnbc1short")).toBeUndefined();
    expect(extractBolt11PaymentHash("not-an-invoice")).toBeUndefined();
  });

  it("parses BOLT11 amounts across multipliers", () => {
    expect(extractBolt11AmountSats(buildTestBolt11("210n", HASH_1))).toBe(21);
    expect(extractBolt11AmountSats(buildTestBolt11("50u", HASH_1))).toBe(5000);
    expect(extractBolt11AmountSats(buildTestBolt11("1m", HASH_1))).toBe(
      100_000,
    );
    expect(extractBolt11AmountSats(buildTestBolt11("210000p", HASH_1))).toBe(
      21,
    );
  });

  it("derives payment_hash from preimage and via paymentHashOf precedence", () => {
    expect(paymentHashFromPreimage(PREIMAGE_1)).toBe(HASH_1);
    expect(paymentHashFromPreimage("short")).toBeUndefined();

    const inv = buildTestBolt11("210n", HASH_1);
    expect(paymentHashOf({ paymentHash: HASH_2, invoice: inv })).toBe(HASH_2);
    expect(paymentHashOf({ invoice: inv })).toBe(HASH_1);
    expect(paymentHashOf({ preimage: PREIMAGE_1 })).toBe(HASH_1);
  });

  it("sanitizes raw kind 9734 JSON descriptions", () => {
    const withComment = JSON.stringify({
      kind: 9734,
      pubkey: ALICE_PK,
      content: "Nice word!",
      tags: [],
    });
    const withoutComment = JSON.stringify({
      kind: 9734,
      pubkey: ALICE_PK,
      content: "   ",
      tags: [],
    });
    expect(sanitizeDescription(withComment)).toBe("Nice word!");
    expect(sanitizeDescription(withoutComment)).toBeUndefined();
    expect(sanitizeDescription("Coffee at the café")).toBe(
      "Coffee at the café",
    );
  });
});

describe("parseZapReceipt", () => {
  it("parses incoming kind 9735 receipt with comment, gameId, and hashes", () => {
    const inv = buildTestBolt11("1000n", HASH_1);
    const zapReq = JSON.stringify({
      kind: 9734,
      pubkey: ALICE_PK,
      content: "GG on QUARTZ!",
      tags: [
        ["p", MY_PK],
        ["a", `30078:${MY_PK}:wordswithzaps_v1_game-42`],
        ["amount", "100000"],
      ],
    });
    const parsed = parseZapReceipt(
      {
        created_at: 1_700_000_000,
        tags: [
          ["p", MY_PK],
          ["bolt11", inv],
          ["preimage", PREIMAGE_1],
          ["description", zapReq],
        ],
      },
      MY_PK,
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.direction).toBe("incoming");
    expect(parsed!.counterpartyPubkey).toBe(ALICE_PK);
    expect(parsed!.comment).toBe("GG on QUARTZ!");
    expect(parsed!.gameId).toBe("game-42");
    expect(parsed!.amountSats).toBe(100);
    expect(parsed!.paymentHash).toBe(HASH_1);
    expect(parsed!.preimage).toBe(PREIMAGE_1);
  });

  it("parses outgoing kind 9735 receipt when sender is myPubkey", () => {
    const zapReq = JSON.stringify({
      kind: 9734,
      pubkey: MY_PK,
      content: "Great play!",
      tags: [
        ["p", BOB_PK],
        ["amount", "21000"],
      ],
    });
    const parsed = parseZapReceipt(
      {
        created_at: 1_700_000_100,
        tags: [
          ["p", BOB_PK],
          ["P", MY_PK],
          ["description", zapReq],
        ],
      },
      MY_PK,
    );

    expect(parsed).not.toBeNull();
    expect(parsed!.direction).toBe("outgoing");
    expect(parsed!.counterpartyPubkey).toBe(BOB_PK);
    expect(parsed!.comment).toBe("Great play!");
    expect(parsed!.amountSats).toBe(21);
  });

  it("returns null for unrelated or malformed receipts", () => {
    const unrelated = parseZapReceipt(
      {
        created_at: 1_700_000_000,
        tags: [
          ["p", BOB_PK],
          [
            "description",
            JSON.stringify({ kind: 9734, pubkey: ALICE_PK, tags: [["p", BOB_PK]] }),
          ],
        ],
      },
      MY_PK,
    );
    expect(unrelated).toBeNull();
    expect(
      parseZapReceipt({ tags: [["description", "{not json"]] }, MY_PK),
    ).toBeNull();
  });
});

describe("matchZapReceiptsToTransactions", () => {
  const baseTx = (overrides: Partial<Transaction>): Transaction => ({
    id: "tx-1",
    type: "incoming",
    amountSats: 21,
    timestamp: 1_700_000_000,
    status: "succeeded",
    ...overrides,
  });

  it("matches deterministically by paymentHash derived from BOLT11 vs preimage", () => {
    const tx = baseTx({
      id: "tx-hash",
      type: "outgoing",
      invoice: buildTestBolt11("210n", HASH_1),
      timestamp: 1_700_000_000,
    });
    const receipt: ParsedZapReceipt = {
      direction: "outgoing",
      counterpartyPubkey: BOB_PK,
      comment: "Matched by hash",
      paymentHash: HASH_1,
      amountSats: 21,
      // Even outside timestamp window, exact hash still matches
      createdAt: 1_700_005_000,
    };

    const [enriched] = matchZapReceiptsToTransactions([tx], [receipt]);
    expect(enriched.zapPubkey).toBe(BOB_PK);
    expect(enriched.zapComment).toBe("Matched by hash");
  });

  it("rejects fallback match when both sides have conflicting payment hashes", () => {
    const tx = baseTx({
      id: "tx-conflict",
      paymentHash: HASH_1,
      timestamp: 1_700_000_000,
    });
    const receipt: ParsedZapReceipt = {
      direction: "incoming",
      counterpartyPubkey: ALICE_PK,
      comment: "Wrong tx",
      paymentHash: HASH_2,
      amountSats: 21,
      createdAt: 1_700_000_001,
    };

    const [result] = matchZapReceiptsToTransactions([tx], [receipt]);
    expect(result.zapPubkey).toBeUndefined();
    expect(result.zapComment).toBeUndefined();
  });

  it("matches 1-to-1 by closest timestamp within 120s and skips swaps/tokens", () => {
    const txs: Transaction[] = [
      baseTx({ id: "t1", timestamp: 1_700_000_000 }),
      baseTx({ id: "t2", timestamp: 1_700_000_050 }),
      baseTx({ id: "swap", timestamp: 1_700_000_000, isSwap: true }),
      baseTx({ id: "usdb", timestamp: 1_700_000_000, asset: "token" }),
    ];
    const receipts: ParsedZapReceipt[] = [
      {
        direction: "incoming",
        counterpartyPubkey: ALICE_PK,
        comment: "First",
        amountSats: 21,
        createdAt: 1_700_000_003,
      },
      {
        direction: "incoming",
        counterpartyPubkey: BOB_PK,
        comment: "Second",
        amountSats: 21,
        createdAt: 1_700_000_048,
      },
    ];

    const out = matchZapReceiptsToTransactions(txs, receipts);
    expect(out[0].zapPubkey).toBe(ALICE_PK);
    expect(out[0].zapComment).toBe("First");
    expect(out[1].zapPubkey).toBe(BOB_PK);
    expect(out[1].zapComment).toBe("Second");
    expect(out[2].zapPubkey).toBeUndefined();
    expect(out[3].zapPubkey).toBeUndefined();
  });

  it("never cross-assigns another person's comment when zapPubkey is already known", () => {
    const tx = baseTx({
      id: "tx-known-alice",
      zapPubkey: ALICE_PK,
      timestamp: 1_700_000_000,
    });
    const bobsReceipt: ParsedZapReceipt = {
      direction: "incoming",
      counterpartyPubkey: BOB_PK,
      comment: "From Bob",
      amountSats: 21,
      createdAt: 1_700_000_005,
    };

    const [result] = matchZapReceiptsToTransactions([tx], [bobsReceipt]);
    expect(result.zapPubkey).toBe(ALICE_PK);
    expect(result.zapComment).toBeUndefined();
  });
});

describe("local outgoing zap metadata store", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  it("persists outgoing zaps and enriches matching wallet transactions instantly", () => {
    const inv = buildTestBolt11("500n", HASH_1);
    recordOutgoingZap(MY_PK, {
      pubkey: BOB_PK,
      comment: "Played ZAPPY for 42 pts",
      gameId: "game-99",
      amountSats: 50,
      timestamp: 1_700_000_500,
      invoice: inv,
      preimage: PREIMAGE_1,
    });

    const txs: Transaction[] = [
      {
        id: "spark-out-1",
        type: "outgoing",
        amountSats: 50,
        timestamp: 1_700_000_502,
        status: "succeeded",
        paymentHash: HASH_1,
      },
    ];

    const [enriched] = applyLocalZapMetadata(MY_PK, txs);
    expect(enriched.zapPubkey).toBe(BOB_PK);
    expect(enriched.zapComment).toBe("Played ZAPPY for 42 pts");
    expect(enriched.zapGameId).toBe("game-99");
  });
});

describe("formatWalletCounterparty", () => {
  it("prefers displayName + clean nip05 handle (stripping _@)", () => {
    expect(
      formatWalletCounterparty(
        { displayName: "Alice", name: "alice", nip05: "_@alice.dev" },
        ALICE_PK,
      ),
    ).toEqual({ primary: "Alice", handle: "alice.dev" });
  });

  it("shows @name when displayName differs and nip05 is absent", () => {
    expect(
      formatWalletCounterparty(
        { displayName: "Bob Builder", name: "bob" },
        BOB_PK,
      ),
    ).toEqual({ primary: "Bob Builder", handle: "@bob" });
  });

  it("falls back to short npub when profile is missing", () => {
    const res = formatWalletCounterparty(undefined, ALICE_PK);
    expect(res.primary.startsWith("npub1")).toBe(true);
    expect(res.handle).toBeUndefined();
  });
});
