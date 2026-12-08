import { decode as nip19Decode } from "nostr-tools/nip19";
import { encrypt as nip49Encrypt, decrypt as nip49Decrypt } from "nostr-tools/nip49";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";

export type PrivateKeyInputKind =
  | "empty"
  | "ncryptsec"
  | "nsec"
  | "npub"
  | "other-nip19"
  | "invalid";

/**
 * Tidies a pasted or scanned key. Keys never contain whitespace, but the
 * encrypted backup sheet prints its ncryptsec over several lines, so copying
 * it from a PDF brings line breaks or spaces along. Also drops a "nostr:" prefix.
 */
export function cleanKeyInput(input: string): string {
  return input.replace(/\s+/g, "").replace(/^nostr:/i, "");
}

/**
 * Classify raw user input pasted into the Private Key login field.
 */
export function classifyPrivateKeyInput(input: string): PrivateKeyInputKind {
  const trimmed = cleanKeyInput(input);
  if (!trimmed) return "empty";

  const lower = trimmed.toLowerCase();
  if (lower.startsWith("ncryptsec1")) return "ncryptsec";
  if (lower.startsWith("nsec1")) return "nsec";
  if (lower.startsWith("npub1")) return "npub";
  if (
    lower.startsWith("nprofile1") ||
    lower.startsWith("nevent1") ||
    lower.startsWith("naddr1") ||
    lower.startsWith("note1")
  ) {
    return "other-nip19";
  }
  return "invalid";
}

/**
 * Decode either a NIP-49 encrypted private key (ncryptsec1..., recommended)
 * or an unencrypted NIP-19 private key (nsec1..., discouraged) into hex.
 */
export function decodePrivateKeyInput(
  input: string,
  password?: string,
): { secretKeyHex: string; format: "ncryptsec" | "nsec" } {
  const trimmed = cleanKeyInput(input);
  const kind = classifyPrivateKeyInput(trimmed);

  if (kind === "empty") {
    throw new Error("Please enter your private key (ncryptsec1... recommended).");
  }
  if (kind === "npub") {
    throw new Error(
      "That's a public key (npub). You need your private key (ncryptsec1... recommended, or nsec1...).",
    );
  }
  if (kind === "other-nip19") {
    throw new Error(
      "That's not a private key. Enter an encrypted ncryptsec1... key (recommended) or nsec1... key.",
    );
  }
  if (kind === "invalid") {
    throw new Error(
      "Invalid key format. Must start with ncryptsec1... (recommended) or nsec1...",
    );
  }

  if (kind === "ncryptsec") {
    if (!password) {
      throw new Error("Please enter the password for your ncryptsec key.");
    }
    try {
      const secretBytes = nip49Decrypt(trimmed.toLowerCase(), password);
      return {
        secretKeyHex: bytesToHex(secretBytes),
        format: "ncryptsec",
      };
    } catch {
      throw new Error(
        "Failed to decrypt ncryptsec key. Check your password and key and try again.",
      );
    }
  }

  // kind === "nsec"
  try {
    const decoded = nip19Decode(trimmed.toLowerCase());
    if (decoded.type !== "nsec") {
      throw new Error("Invalid key format. Must be an ncryptsec1... or nsec1... private key.");
    }
    return {
      secretKeyHex: bytesToHex(decoded.data),
      format: "nsec",
    };
  } catch {
    throw new Error("Invalid nsec key. Please check and try again.");
  }
}

/**
 * Encrypt a 32-byte hex private key into a NIP-49 ncryptsec1... string.
 */
export function encryptToNcryptsec(
  secretKeyHex: string,
  password: string,
  logn: number = 16,
): string {
  if (!password) {
    throw new Error("Please enter a password to encrypt your private key.");
  }
  const secretBytes = hexToBytes(secretKeyHex);
  return nip49Encrypt(secretBytes, password, logn, 0x02);
}
