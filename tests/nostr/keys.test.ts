import { describe, it, expect } from "vitest";
import { generateSecretKey } from "nostr-tools/pure";
import { nip19 } from "nostr-tools";
import { bytesToHex } from "@noble/hashes/utils";
import {
  classifyPrivateKeyInput,
  decodePrivateKeyInput,
  encryptToNcryptsec,
} from "../../src/nostr/keys";

describe("NIP-49 ncryptsec & NIP-19 nsec key helpers", () => {
  const sampleSecretBytes = generateSecretKey();
  const sampleSecretHex = bytesToHex(sampleSecretBytes);
  const sampleNsec = nip19.nsecEncode(sampleSecretBytes);
  const sampleNpub = nip19.npubEncode(
    "0000000000000000000000000000000000000000000000000000000000000001",
  );

  it("classifies ncryptsec, nsec, npub, other nip19, empty, and invalid strings", () => {
    expect(classifyPrivateKeyInput("")).toBe("empty");
    expect(classifyPrivateKeyInput("   ")).toBe("empty");
    expect(classifyPrivateKeyInput("  NCRYPTSEC1abc123 ")).toBe("ncryptsec");
    expect(classifyPrivateKeyInput(sampleNsec)).toBe("nsec");
    expect(classifyPrivateKeyInput(sampleNpub)).toBe("npub");
    expect(classifyPrivateKeyInput("nprofile1xyz")).toBe("other-nip19");
    expect(classifyPrivateKeyInput("nevent1xyz")).toBe("other-nip19");
    expect(classifyPrivateKeyInput("note1xyz")).toBe("other-nip19");
    expect(classifyPrivateKeyInput("hello-world")).toBe("invalid");
  });

  it("encrypts a private key to ncryptsec1... and decrypts it back with the password", () => {
    const ncryptsec = encryptToNcryptsec(sampleSecretHex, "my-strong-pass", 12);
    expect(ncryptsec.startsWith("ncryptsec1")).toBe(true);

    const decoded = decodePrivateKeyInput(`  ${ncryptsec.toUpperCase()}  `, "my-strong-pass");
    expect(decoded).toEqual({
      secretKeyHex: sampleSecretHex,
      format: "ncryptsec",
    });
  });

  it("supports default NIP-49 logn=16 round-trip", () => {
    const ncryptsec = encryptToNcryptsec(sampleSecretHex, "sats-4-words");
    expect(ncryptsec.startsWith("ncryptsec1")).toBe(true);

    const decoded = decodePrivateKeyInput(ncryptsec, "sats-4-words");
    expect(decoded.secretKeyHex).toBe(sampleSecretHex);
    expect(decoded.format).toBe("ncryptsec");
  });

  it("rejects ncryptsec with missing or wrong password", () => {
    const ncryptsec = encryptToNcryptsec(sampleSecretHex, "correct-horse", 12);

    expect(() => decodePrivateKeyInput(ncryptsec, "")).toThrow(/password/i);
    expect(() => decodePrivateKeyInput(ncryptsec, "wrong-password")).toThrow(
      /decrypt/i,
    );
  });

  it("still decodes raw nsec1... keys (discouraged in UI)", () => {
    const decoded = decodePrivateKeyInput(sampleNsec);
    expect(decoded).toEqual({
      secretKeyHex: sampleSecretHex,
      format: "nsec",
    });
  });

  it("rejects npub, other nip19 entities, and malformed keys", () => {
    expect(() => decodePrivateKeyInput(sampleNpub)).toThrow(/public key/i);
    expect(() => decodePrivateKeyInput("note1abc")).toThrow(/not a private key/i);
    expect(() => decodePrivateKeyInput("not-a-key")).toThrow(/invalid key format/i);
    expect(() => decodePrivateKeyInput("nsec1invalidchecksum")).toThrow(/invalid nsec/i);
    expect(() => encryptToNcryptsec(sampleSecretHex, "")).toThrow(/password/i);
  });
});
