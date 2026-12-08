import { describe, expect, it } from "vitest";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { encrypt as nip49Encrypt } from "nostr-tools/nip49";
import {
  ascii,
  backupSheetFilename,
  buildBackupSheet,
} from "../../src/utils/backupSheet";

const sk = generateSecretKey();
const nsec = nip19.nsecEncode(sk);
const npub = nip19.npubEncode(getPublicKey(sk));
const ncryptsec = nip49Encrypt(sk, "correct horse battery staple", 4);

async function pdfText(blob: Blob): Promise<string> {
  return new TextDecoder().decode(await blob.arrayBuffer());
}

describe("buildBackupSheet", () => {
  it("writes a PDF whose xref points at every object", async () => {
    const text = await pdfText(buildBackupSheet({ nsec, npub, name: "Alice" }));
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);

    const startxref = Number(text.match(/startxref\n(\d+)\n/)?.[1]);
    expect(text.slice(startxref, startxref + 4)).toBe("xref");

    const offsets = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map(
      (m) => Number(m[1]),
    );
    expect(offsets.length).toBe(9);
    offsets.forEach((offset, i) => {
      expect(text.slice(offset).startsWith(`${i + 1} 0 obj`)).toBe(true);
    });

    const length = Number(text.match(/<< \/Length (\d+) >>\nstream\n/)?.[1]);
    const streamStart = text.indexOf("stream\n") + "stream\n".length;
    expect(text.slice(streamStart + length, streamStart + length + 10)).toBe(
      "\nendstream",
    );
  });

  it("prints the nsec, npub, and name on the plain card", async () => {
    const text = await pdfText(buildBackupSheet({ nsec, npub, name: "Alice" }));
    expect(text).toContain(`(${nsec})`);
    expect(text).toContain(`(${npub})`);
    expect(text).toContain("(Alice)");
    // Parentheses are escaped inside PDF strings.
    expect(text).toContain("SECRET KEY \\(NSEC\\)");
  });

  it("never puts the nsec on the encrypted card", async () => {
    const text = await pdfText(
      buildBackupSheet({ nsec, ncryptsec, npub, name: "Alice" }),
    );
    expect(text).not.toContain(nsec);
    expect(text).toContain("NCRYPTSEC");
    // The ncryptsec is split across lines, so check the pieces.
    for (let i = 0; i < ncryptsec.length; i += 54) {
      expect(text).toContain(`(${ncryptsec.slice(i, i + 54)})`);
    }
  });

  it("falls back to a generic name and refuses an empty key", () => {
    expect(() => buildBackupSheet({ npub, nsec: "" })).toThrow();
    expect(ascii("Zoë 🎲 (pro)")).toBe("Zoe  (pro)");
  });

  it("escapes PDF string delimiters in the name", async () => {
    const text = await pdfText(buildBackupSheet({ nsec, npub, name: "a(b)c\\d" }));
    expect(text).toContain("(a\\(b\\)c\\\\d)");
  });
});

describe("backupSheetFilename", () => {
  it("names the two variants differently", () => {
    expect(backupSheetFilename(npub, false)).toBe(
      `wordswithzaps-key-${npub.slice(0, 12)}.pdf`,
    );
    expect(backupSheetFilename(npub, true)).toBe(
      `wordswithzaps-encrypted-key-${npub.slice(0, 12)}.pdf`,
    );
  });
});
