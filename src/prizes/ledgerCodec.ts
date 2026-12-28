/** The ledger's wire format, before NIP-44 encryption (see utils/packedJson). */

import { MAX_PACKED_LENGTH, packJson, unpackJson } from "../utils/packedJson";
import type { PrizeLedger } from "./ledger";

export const MAX_ENCODED_LEDGER = MAX_PACKED_LENGTH;

export function encodeLedger(ledger: PrizeLedger): Promise<string> {
  return packJson(ledger);
}

/**
 * Reads either format. Returns null for anything unreadable (or a newer
 * version), so callers never overwrite a copy they couldn't understand.
 */
export async function decodeLedger(text: string): Promise<PrizeLedger | null> {
  try {
    const parsed = (await unpackJson(text)) as PrizeLedger;
    if (parsed?.v !== 1 || typeof parsed.games !== "object" || !parsed.games) return null;
    return {
      v: 1,
      games: parsed.games ?? {},
      earned: parsed.earned ?? {},
      sent: parsed.sent ?? [],
      unseen: parsed.unseen ?? [],
      ...(parsed.computerResetAt ? { computerResetAt: parsed.computerResetAt } : {}),
    };
  } catch {
    return null;
  }
}
