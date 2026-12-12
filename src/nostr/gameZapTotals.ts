/**
 * Zaps the two players sent each other during a game, for the end screen and
 * the result card.
 *
 * Counts public zap receipts (kind 9735) tagged with the game's address, plus
 * the signed-in player's own local zap records for the game, so zaps from a
 * wallet that never published a receipt still count on the sender's side.
 */

import { fetchEvents, getDiscoveryRelayUrls } from "./client";
import { getGameThreadAddress, type GameThreadContext } from "./share";
import {
  extractBolt11AmountSats,
  loadLocalZapMetadata,
  paymentHashOf,
  type LocalZapMeta,
} from "../wallet/zapHistory";

export interface PlayerZapTotal {
  sats: number;
  count: number;
}

export interface GameZapTotals {
  sats: number;
  count: number;
  /** Keyed by the sender's lowercase hex pubkey. */
  bySender: Record<string, PlayerZapTotal>;
}

/** The parts of a zap receipt this module needs. */
interface ReceiptLike {
  id?: string;
  tags: string[][];
}

interface CountedZap {
  sender: string;
  recipient?: string;
  sats: number;
  paymentHash?: string;
  invoice?: string;
}

/** Sender, recipient and amount of a receipt, or null when it can't be read. */
export function readGameZapReceipt(event: ReceiptLike): CountedZap | null {
  const desc = event.tags.find((t) => t[0] === "description")?.[1];
  if (!desc) return null;
  let zapReq: { pubkey?: unknown; tags?: unknown };
  try {
    zapReq = JSON.parse(desc);
  } catch {
    return null;
  }
  if (typeof zapReq.pubkey !== "string") return null;
  const reqTags = Array.isArray(zapReq.tags) ? (zapReq.tags as string[][]) : [];

  const invoice = event.tags.find((t) => t[0] === "bolt11")?.[1]?.trim().toLowerCase();
  let sats = extractBolt11AmountSats(invoice);
  if (!sats) {
    const msats = parseInt(reqTags.find((t) => t[0] === "amount")?.[1] ?? "", 10);
    if (Number.isFinite(msats) && msats > 0) sats = Math.floor(msats / 1000);
  }
  if (!sats || sats <= 0) return null;

  const preimage = event.tags.find((t) => t[0] === "preimage")?.[1]?.trim().toLowerCase();
  const recipient =
    event.tags.find((t) => t[0] === "p")?.[1] ?? reqTags.find((t) => t[0] === "p")?.[1];
  return {
    sender: zapReq.pubkey.toLowerCase(),
    recipient: recipient?.toLowerCase(),
    sats,
    invoice: invoice || undefined,
    paymentHash: paymentHashOf({ invoice, preimage }),
  };
}

/**
 * Totals for zaps between the two players. Receipts are deduplicated by id and
 * payment; zaps to anyone else (or to yourself) are ignored. `local` adds the
 * signed-in player's own zaps to the opponent that have no public receipt.
 */
export function summarizeGameZaps(
  receipts: ReceiptLike[],
  players: [string, string],
  local: { me: string; records: LocalZapMeta[]; gameId: string } | null = null,
): GameZapTotals {
  const [a, b] = players.map((p) => p.toLowerCase());
  const other: Record<string, string> = { [a]: b, [b]: a };
  const seenIds = new Set<string>();
  const seenPayments = new Set<string>();
  const zaps: CountedZap[] = [];

  const paymentKeys = (z: { paymentHash?: string; invoice?: string }) =>
    [z.paymentHash, z.invoice].filter(Boolean) as string[];

  for (const ev of receipts) {
    if (ev.id) {
      if (seenIds.has(ev.id)) continue;
      seenIds.add(ev.id);
    }
    const z = readGameZapReceipt(ev);
    if (!z || !(z.sender in other) || z.recipient !== other[z.sender]) continue;
    const keys = paymentKeys(z);
    if (keys.some((k) => seenPayments.has(k))) continue;
    keys.forEach((k) => seenPayments.add(k));
    zaps.push(z);
  }

  if (local) {
    const me = local.me.toLowerCase();
    const opponent = other[me];
    if (opponent) {
      for (const r of local.records) {
        if (r.type !== "outgoing" || r.gameId !== local.gameId) continue;
        if (r.pubkey.toLowerCase() !== opponent || !(r.amountSats > 0)) continue;
        const z: CountedZap = {
          sender: me,
          sats: r.amountSats,
          paymentHash: paymentHashOf({ paymentHash: r.paymentHash, invoice: r.invoice, preimage: r.preimage }),
          invoice: r.invoice?.toLowerCase(),
        };
        const keys = paymentKeys(z);
        // Without a payment key there's no way to tell it from a receipt.
        if (keys.length === 0 || keys.some((k) => seenPayments.has(k))) continue;
        keys.forEach((k) => seenPayments.add(k));
        zaps.push(z);
      }
    }
  }

  const totals: GameZapTotals = { sats: 0, count: 0, bySender: {} };
  for (const z of zaps) {
    totals.sats += z.sats;
    totals.count += 1;
    const t = (totals.bySender[z.sender] ??= { sats: 0, count: 0 });
    t.sats += z.sats;
    t.count += 1;
  }
  return totals;
}

/** Fetch and total the zaps the two players sent each other in a game. */
export async function fetchGameZapTotals(
  context: GameThreadContext,
  myPubkey: string,
): Promise<GameZapTotals> {
  const { gameId, playerOne, playerTwo } = context;
  if (!playerTwo) return { sats: 0, count: 0, bySender: {} };
  const relayUrls = await getDiscoveryRelayUrls([playerOne, playerTwo]).catch(() => []);
  const receipts = await fetchEvents(
    { kinds: [9735], "#a": [getGameThreadAddress(gameId, playerOne)], limit: 500 },
    { relayUrls, timeoutMs: 5000 },
  ).catch(() => []);
  return summarizeGameZaps(receipts, [playerOne, playerTwo], {
    me: myPubkey,
    records: loadLocalZapMetadata(myPubkey),
    gameId,
  });
}
