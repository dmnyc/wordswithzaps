import { describe, expect, it } from "vitest";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { encrypt as nip49Encrypt } from "nostr-tools/nip49";
import { bytesToHex } from "@noble/hashes/utils";
import { buildBackupSheet } from "../../src/utils/backupSheet";
import {
  NCRYPTSEC_LENGTH,
  extractSecretFromPdfText,
  extractSecretFromText,
  secretFromPdfFile,
} from "../../src/utils/keyScan";
import { classifyPrivateKeyInput, cleanKeyInput, decodePrivateKeyInput } from "../../src/nostr/keys";

const sk = generateSecretKey();
const nsec = nip19.nsecEncode(sk);
const npub = nip19.npubEncode(getPublicKey(sk));
const ncryptsec = nip49Encrypt(sk, "correct horse battery staple", 4);

describe("extractSecretFromText", () => {
  it("finds an nsec or ncryptsec, with or without a nostr: prefix", () => {
    expect(extractSecretFromText(nsec)).toBe(nsec);
    expect(extractSecretFromText(`nostr:${nsec}`)).toBe(nsec);
    expect(extractSecretFromText(ncryptsec.toUpperCase())).toBe(ncryptsec);
    expect(extractSecretFromText(npub)).toBe("");
  });
});

describe("reading our backup sheets", () => {
  it("reads the nsec from the plain sheet", async () => {
    const sheet = buildBackupSheet({ nsec, npub, name: "Alice" });
    expect(await secretFromPdfFile(sheet)).toBe(nsec);
  });

  it("joins the ncryptsec printed over several lines", async () => {
    expect(ncryptsec.length).toBe(NCRYPTSEC_LENGTH);
    const sheet = buildBackupSheet({ ncryptsec, npub, name: "Alice" });
    expect(await secretFromPdfFile(sheet)).toBe(ncryptsec);
  });

  it("doesn't join a caption onto a key", () => {
    const text = `(${ncryptsec.slice(0, 60)}) Tj (SCAN TO SIGN IN) Tj`;
    expect(extractSecretFromPdfText(text)).toBe(ncryptsec.slice(0, 60));
  });

  it("rejects a PDF without a key", async () => {
    const blob = new Blob(["%PDF-1.4\n(hello) Tj\n%%EOF"]);
    await expect(secretFromPdfFile(blob)).rejects.toThrow(/No key found/);
  });
});

describe("pasted keys", () => {
  it("ignore line breaks and spaces from a multi-line copy", () => {
    const pasted = `${ncryptsec.slice(0, 54)}\n${ncryptsec.slice(54, 108)} ${ncryptsec.slice(108)}`;
    expect(cleanKeyInput(pasted)).toBe(ncryptsec);
    expect(classifyPrivateKeyInput(pasted)).toBe("ncryptsec");
    const { secretKeyHex } = decodePrivateKeyInput(
      pasted,
      "correct horse battery staple",
    );
    expect(secretKeyHex).toBe(bytesToHex(sk));
  });

  it("accept a nostr: prefix", () => {
    expect(decodePrivateKeyInput(`nostr:${nsec}`).format).toBe("nsec");
  });
});
