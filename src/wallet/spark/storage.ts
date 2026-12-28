/**
 * Spark Wallet Mnemonic Storage
 *
 * Stores the Breez SDK mnemonic in localStorage, encrypted with NIP-44
 * (encrypt-to-self). Only the user's Nostr private key can decrypt it.
 *
 * V1 (legacy): AES-GCM with key derived from pubkey (effectively unencrypted
 * since pubkey is public). Detected as raw hex string in localStorage.
 *
 * V2 (current): NIP-44 encrypt-to-self via the user's Nostr signer.
 * Stored as JSON: { version: 2, ciphertext: "<nip44_blob>" }
 */

import { sha256 } from "@noble/hashes/sha2";
import { hexToBytes } from "@noble/hashes/utils";
import { getEncryptionProvider } from "../../nostr/encryption";
import { getCurrentUser } from "../../nostr/client";
import { SignerReadError } from "../../nostr/signerCheck";

const LOCAL_STORAGE_KEY_PREFIX = "spark_wallet_";
// Shares the prefix so clearing the wallets clears these too.
const OWN_ADDRESS_KEY_PREFIX = `${LOCAL_STORAGE_KEY_PREFIX}address_`;
const BACKUP_CONFIRMED_KEY_PREFIX = "wwz_backup_confirmed_";
const ALREADY_SAVED =
  "A Spark wallet is already saved on this device. Go back and reconnect it.";

interface EncryptedMnemonicV2 {
  version: 2;
  ciphertext: string;
}

// ── V1 Legacy (kept only for migration) ──────────────────────────────────

async function deriveKeyLegacy(pubkey: string): Promise<CryptoKey> {
  const pubkeyBytes = hexToBytes(pubkey);
  const keyMaterial = sha256(pubkeyBytes);
  const keyBuffer = new Uint8Array(keyMaterial).buffer as ArrayBuffer;
  return crypto.subtle.importKey("raw", keyBuffer, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

async function decryptV1(pubkey: string, storedHex: string): Promise<string | null> {
  try {
    const storedData = hexToBytes(storedHex);
    const iv = storedData.slice(0, 12);
    const ciphertext = storedData.slice(12);
    const key = await deriveKeyLegacy(pubkey);
    const decrypted = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      ciphertext,
    );
    return new TextDecoder().decode(decrypted);
  } catch (error) {
    console.error("[Spark Storage] Failed to decrypt V1 mnemonic:", error);
    return null;
  }
}

// ── V2 NIP-44 ────────────────────────────────────────────────────────────

function isV2(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw);
    return parsed?.version === 2;
  } catch {
    return false;
  }
}

/** Throws when a wallet is already saved, since replacing it could lose its phrase. */
export function assertNoSavedMnemonic(pubkey: string): void {
  if (hasMnemonic(pubkey)) throw new Error(ALREADY_SAVED);
}

/**
 * Saves an encrypted mnemonic to localStorage using NIP-44 encrypt-to-self.
 * The signer can take a while, so the saved entry must still be `replacing`
 * (by default, none) when it answers.
 */
export async function saveMnemonic(
  pubkey: string,
  mnemonic: string,
  replacing: string | null = null,
): Promise<void> {
  const user = getCurrentUser();
  if (!user?.pubkey) {
    throw new Error("Must be logged in to save mnemonic");
  }

  const provider = getEncryptionProvider();
  const ciphertext = await provider.encrypt(user.pubkey, mnemonic);
  if (getStoredMnemonic(pubkey) !== replacing) throw new Error(ALREADY_SAVED);
  saveMnemonicCiphertext(pubkey, ciphertext);
}

/**
 * Saves a mnemonic that is already encrypted to the user with NIP-44, such as
 * an online backup, without asking the signer to encrypt it again.
 */
export function saveMnemonicCiphertext(pubkey: string, ciphertext: string): void {
  const data: EncryptedMnemonicV2 = { version: 2, ciphertext };
  localStorage.setItem(
    `${LOCAL_STORAGE_KEY_PREFIX}${pubkey}`,
    JSON.stringify(data),
  );
}

/**
 * Loads and decrypts a mnemonic from localStorage.
 * Handles both V2 (NIP-44) and V1 (legacy AES-GCM) formats.
 * V1 mnemonics are silently migrated to V2 on load.
 * Throws SignerReadError when the signer didn't decrypt it.
 */
export async function loadMnemonic(pubkey: string): Promise<string | null> {
  const raw = localStorage.getItem(`${LOCAL_STORAGE_KEY_PREFIX}${pubkey}`);
  if (!raw) return null;

  // V2: NIP-44 encrypted
  if (isV2(raw)) {
    const data: EncryptedMnemonicV2 = JSON.parse(raw);
    const user = getCurrentUser();
    if (!user?.pubkey) {
      console.error("[Spark Storage] Not logged in, cannot decrypt V2 mnemonic");
      return null;
    }
    try {
      return await getEncryptionProvider().decrypt(user.pubkey, data.ciphertext);
    } catch (cause) {
      throw new SignerReadError(
        "Your signer didn't unlock the saved Spark wallet. Try again and approve the request.",
        { cause },
      );
    }
  }

  // V1 legacy: AES-GCM with pubkey-derived key
  const mnemonic = await decryptV1(pubkey, raw);
  if (mnemonic) {
    // Silent migration: re-encrypt as V2
    try {
      await saveMnemonic(pubkey, mnemonic, raw);
      console.log("[Spark Storage] Migrated mnemonic from V1 to V2 (NIP-44)");
    } catch (error) {
      // Migration failed (e.g. signer not ready) — not fatal, will retry next load
      console.warn("[Spark Storage] V1→V2 migration deferred:", error);
    }
  }
  return mnemonic;
}

/**
 * Checks if a mnemonic exists in local storage for a given public key.
 * @param pubkey The user's Nostr public key (hex string).
 * @returns True if a mnemonic exists, false otherwise.
 */
export function hasMnemonic(pubkey: string): boolean {
  return localStorage.getItem(`${LOCAL_STORAGE_KEY_PREFIX}${pubkey}`) !== null;
}

/** The saved entry as stored, still encrypted. */
export function getStoredMnemonic(pubkey: string): string | null {
  return localStorage.getItem(`${LOCAL_STORAGE_KEY_PREFIX}${pubkey}`);
}

/**
 * Deletes a mnemonic from local storage for a given public key.
 * @param pubkey The user's Nostr public key (hex string).
 */
export function deleteMnemonic(pubkey: string): void {
  localStorage.removeItem(`${LOCAL_STORAGE_KEY_PREFIX}${pubkey}`);
  setOwnAddress(pubkey, null);
  setBackupConfirmed(pubkey, null);
}

/**
 * Whether the saved wallet's phrase is known to be kept somewhere else: an
 * online backup, or the player typed it in. Null when that isn't known.
 */
export function getBackupConfirmed(pubkey: string): boolean | null {
  try {
    const stored = localStorage.getItem(`${BACKUP_CONFIRMED_KEY_PREFIX}${pubkey}`);
    return stored === null ? null : stored === "true";
  } catch {
    return null;
  }
}

export function setBackupConfirmed(pubkey: string, confirmed: boolean | null): void {
  const key = `${BACKUP_CONFIRMED_KEY_PREFIX}${pubkey}`;
  try {
    if (confirmed === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(confirmed));
  } catch {
    // Storage is full or blocked: the reminder shows again.
  }
}

/**
 * The Lightning address the player says already pays the saved wallet, such as
 * one from the app it was imported from. Breez can't look those up.
 */
export function getOwnAddress(pubkey: string): string | null {
  try {
    return localStorage.getItem(`${OWN_ADDRESS_KEY_PREFIX}${pubkey}`);
  } catch {
    return null;
  }
}

export function setOwnAddress(pubkey: string, address: string | null): void {
  const key = `${OWN_ADDRESS_KEY_PREFIX}${pubkey}`;
  if (address) localStorage.setItem(key, address);
  else localStorage.removeItem(key);
}

/**
 * Clears all Spark wallet mnemonics from local storage.
 */
export function clearAllSparkWallets(): void {
  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(LOCAL_STORAGE_KEY_PREFIX)) {
      keysToRemove.push(key);
    }
  }
  keysToRemove.forEach((key) => localStorage.removeItem(key));
}

export default {
  saveMnemonic,
  loadMnemonic,
  hasMnemonic,
  deleteMnemonic,
  clearAllSparkWallets,
};
