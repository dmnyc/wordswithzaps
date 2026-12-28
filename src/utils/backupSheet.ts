/**
 * Printable account backup: a one-page "key card" PDF with the player's key as
 * text and as a QR code.
 *
 * Built by hand rather than with a PDF library, following Sidecar's
 * pdf-backup.js: the page is only rectangles and text in the standard PDF
 * fonts every reader ships, so a library would add hundreds of KB for nothing.
 * Everything happens in the browser; the key never leaves the device.
 *
 * Two variants, never combined in one file:
 * - plain: the nsec. Anyone holding the card can sign in.
 * - encrypted: the NIP-49 ncryptsec. Useless without the password, which is
 *   never printed.
 */
import qrcode from "qrcode-generator";
import { LETTER_VALUES } from "../engine/constants";

const PAGE_W = 612; // US Letter in points
const PAGE_H = 792;
const MARGIN = 54;

type RGB = [number, number, number];
const INK: RGB = [0.1, 0.1, 0.12];
const MUTED: RGB = [0.42, 0.42, 0.45];
const WHITE: RGB = [1, 1, 1];

// Fonts on the page (standard 14, nothing embedded).
const F_COURIER = "F1";
const F_COURIER_BOLD = "F2";
const F_HELV = "F3";
const F_HELV_BOLD = "F4";

/** PDF strings here are plain ASCII; fold anything else rather than print garbage. */
export function ascii(s: unknown): string {
  return String(s ?? "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7E]/g, "")
    .trim();
}

const esc = (s: string) => ascii(s).replace(/([\\()])/g, "\\$1");

// Courier is exactly 0.6 em per character, so centered Courier text is simple
// arithmetic. Everything centered on the page is set in Courier.
const courierWidth = (s: string, size: number) => ascii(s).length * 0.6 * size;

// Helvetica-Bold widths (per 1000 em) for the tile letters, from the font's AFM.
const HELV_BOLD_CAPS: Record<string, number> = {
  A: 722, B: 722, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278,
  J: 556, K: 722, L: 611, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722,
  S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
};

function content() {
  const ops: string[] = [];
  // Layout thinks top-down; PDF's origin is bottom-left. Flip in one place.
  const api = {
    fill(c: RGB) {
      ops.push(`${c[0]} ${c[1]} ${c[2]} rg`);
      return api;
    },
    stroke(c: RGB) {
      ops.push(`${c[0]} ${c[1]} ${c[2]} RG`);
      return api;
    },
    lineWidth(w: number) {
      ops.push(`${w} w`);
      return api;
    },
    rect(x: number, yTop: number, w: number, h: number, mode: "f" | "S" | "B" = "f") {
      ops.push(`${x} ${PAGE_H - yTop - h} ${w} ${h} re ${mode}`);
      return api;
    },
    line(x1: number, y1: number, x2: number, y2: number) {
      ops.push(`${x1} ${PAGE_H - y1} m ${x2} ${PAGE_H - y2} l S`);
      return api;
    },
    text(x: number, yBaseline: number, str: string, size: number, font: string) {
      ops.push(
        `BT /${font} ${size} Tf ${x} ${PAGE_H - yBaseline} Td (${esc(str)}) Tj ET`,
      );
      return api;
    },
    centered(yBaseline: number, str: string, size: number, font: string) {
      return api.text((PAGE_W - courierWidth(str, size)) / 2, yBaseline, str, size, font);
    },
    /** Letter-spaced centered Courier, for the heading. */
    tracked(yBaseline: number, str: string, size: number, font: string, track: number) {
      const chars = ascii(str).split("");
      const step = 0.6 * size + track;
      let x = (PAGE_W - (chars.length * step - track)) / 2;
      for (const ch of chars) {
        if (ch !== " ") api.text(x, yBaseline, ch, size, font);
        x += step;
      }
      return api;
    },
    toString() {
      return ops.join("\n");
    },
  };
  return api;
}
type Content = ReturnType<typeof content>;

/** Writes the object graph, xref table, and trailer. Offsets count encoded bytes. */
function assemble(objects: string[]): Blob {
  const enc = new TextEncoder();
  const parts = ["%PDF-1.4\n"];
  let bytes = enc.encode(parts[0]).length;
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(bytes);
    const chunk = `${i + 1} 0 obj\n${body}\nendobj\n`;
    parts.push(chunk);
    bytes += enc.encode(chunk).length;
  });
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) xref += `${String(off).padStart(10, "0")} 00000 n \n`;
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${bytes}\n%%EOF\n`;
  parts.push(xref);
  return new Blob(parts, { type: "application/pdf" });
}

/** QR as vector squares, so it prints sharp at any size. */
function drawQr(c: Content, value: string, x: number, yTop: number, size: number) {
  const qr = qrcode(0, "M");
  qr.addData(value);
  qr.make();
  const count = qr.getModuleCount();
  const quiet = 4; // recommended quiet zone, for a creased sheet under a camera
  const scale = size / (count + quiet * 2);
  const ox = x + quiet * scale;
  const oy = yTop + quiet * scale;
  c.fill(WHITE).rect(x, yTop, size, size);
  c.fill(INK);
  for (let r = 0; r < count; r++) {
    for (let col = 0; col < count; col++) {
      if (!qr.isDark(r, col)) continue;
      // Slight overlap so neighboring squares never show hairline gaps.
      c.rect(ox + col * scale, oy + r * scale, scale + 0.02, scale + 0.02);
    }
  }
}

/** "WORDS WITH ZAPS" as a row of game tiles. */
function drawTileHeader(c: Content, yTop: number) {
  const words = ["WORDS", "WITH", "ZAPS"];
  const size = 26;
  const gap = 3;
  const wordGap = 12;
  const letters = words.join("").length;
  const width =
    letters * size + (letters - words.length) * gap + (words.length - 1) * wordGap;
  let x = (PAGE_W - width) / 2;
  words.forEach((word, wi) => {
    for (const ch of word) {
      // Outlined, not filled: the card is meant to be printed.
      c.fill(WHITE).stroke(INK).lineWidth(0.9).rect(x, yTop, size, size, "B");
      const letterSize = 15;
      const lw = ((HELV_BOLD_CAPS[ch] ?? 667) / 1000) * letterSize;
      c.fill(INK).text(x + (size - lw) / 2 - 2, yTop + 18.5, ch, letterSize, F_HELV_BOLD);
      const value = String(LETTER_VALUES[ch] ?? "");
      c.text(x + size - 3 - value.length * 3.4, yTop + size - 3, value, 6, F_HELV);
      x += size + gap;
    }
    x += wi < words.length - 1 ? wordGap - gap : 0;
  });
}

function drawLabel(c: Content, x: number, y: number, label: string) {
  c.fill(MUTED).text(x, y, label, 7.5, F_HELV_BOLD);
}

function drawList(
  c: Content,
  x: number,
  y: number,
  title: string,
  items: string[][],
  numbered: boolean,
) {
  c.fill(INK).text(x, y, title, 10, F_HELV_BOLD);
  let cy = y + 18;
  items.forEach((lines, i) => {
    if (numbered) c.fill(INK).text(x, cy, `${i + 1}.`, 9.5, F_HELV_BOLD);
    else c.fill(INK).rect(x + 1, cy - 5, 3.2, 3.2);
    lines.forEach((line, li) => {
      c.fill(INK).text(x + 13, cy + li * 12.5, line, 9.5, F_HELV);
    });
    cy += lines.length * 12.5 + 6;
  });
}

/** Splits a long key into lines that fit the box. */
function chunk(s: string, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; i += n) out.push(s.slice(i, i + n));
  return out;
}

export interface BackupSheetOptions {
  npub: string;
  /** The plain key. Ignored when `ncryptsec` is given. */
  nsec?: string;
  /** Password-encrypted key (NIP-49). Makes this the encrypted card. */
  ncryptsec?: string;
  name?: string;
  date?: Date;
}

export function buildBackupSheet(opts: BackupSheetOptions): Blob {
  const encrypted = Boolean(opts.ncryptsec);
  const secret = ascii(encrypted ? opts.ncryptsec : opts.nsec);
  if (!secret) throw new Error("No key to put on the backup sheet.");
  const npub = ascii(opts.npub);
  const name = ascii(opts.name).slice(0, 40) || "The holder of this card";
  const created = (opts.date ?? new Date()).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const c = content();
  const right = PAGE_W - MARGIN;

  // Paint the page white so viewers in dark mode still show a printable sheet.
  c.fill(WHITE).rect(0, 0, PAGE_W, PAGE_H);

  drawTileHeader(c, 54);
  c.fill(INK).tracked(108, encrypted ? "ENCRYPTED KEY CARD" : "ACCOUNT KEY CARD", 12, F_COURIER_BOLD, 2);
  c.fill(MUTED).centered(
    123,
    encrypted
      ? "YOUR ACCOUNT KEY, LOCKED WITH YOUR PASSWORD."
      : "KEEP THIS CARD. IT IS THE ONLY WAY BACK INTO YOUR ACCOUNT.",
    8.5,
    F_COURIER,
  );
  c.stroke(INK).lineWidth(0.75).line(MARGIN, 138, right, 138);

  // Who and when
  drawLabel(c, MARGIN, 160, "PLAYER");
  c.fill(INK).text(MARGIN, 178, name, 14, F_HELV_BOLD);
  drawLabel(c, 400, 160, "CREATED");
  c.fill(INK).text(400, 178, created, 11, F_HELV);
  drawLabel(c, MARGIN, 204, "PUBLIC KEY (NPUB) - SAFE TO SHARE");
  c.fill(INK).text(MARGIN, 219, npub, 9.5, F_COURIER);

  // The key box
  const boxTop = 238;
  const bandH = 24;
  const keyLines = encrypted ? chunk(secret, 54) : [secret];
  const keySize = encrypted ? 10 : 11;
  const keyTop = boxTop + bandH + 26;
  const qrSize = 190;
  const qrTop = keyTop + (keyLines.length - 1) * 14 + 14;
  const captionY = qrTop + qrSize + 16;
  const boxBottom = captionY + 14;

  // A ruled heading rather than a solid band, to save ink.
  c.stroke(INK).lineWidth(0.75).line(MARGIN, boxTop + bandH, right, boxTop + bandH);
  c.fill(INK).centered(
    boxTop + 16,
    encrypted
      ? "ENCRYPTED KEY (NCRYPTSEC) - NEEDS YOUR PASSWORD"
      : "SECRET KEY (NSEC) - COPY IT EXACTLY",
    10,
    F_COURIER_BOLD,
  );
  keyLines.forEach((line, i) => {
    c.fill(INK).centered(keyTop + i * 14, line, keySize, F_COURIER_BOLD);
  });
  drawQr(c, secret, (PAGE_W - qrSize) / 2, qrTop, qrSize);
  c.fill(MUTED).centered(
    captionY,
    encrypted
      ? "SCAN TO SIGN IN, THEN ENTER YOUR PASSWORD."
      : "SCAN TO SIGN IN. THIS CODE IS YOUR SECRET KEY.",
    8,
    F_COURIER,
  );
  c.stroke(INK).lineWidth(1.5).rect(MARGIN, boxTop, right - MARGIN, boxBottom - boxTop, "S");

  // Instructions and warnings, side by side
  const listTop = boxBottom + 32;
  drawList(
    c,
    MARGIN,
    listTop,
    "HOW TO SIGN IN",
    [
      ["Go to wordswithzaps.top and open", '"Sign in with key."'],
      encrypted
        ? ["Enter the key above or scan the code,", "then type your password."]
        : ["Enter the key above, or scan the code."],
      [
        "The same key works in other Nostr apps,",
        "like Jumble, Amethyst, Primal and Amber.",
      ],
      [
        "On a computer, import it into Sidecar or",
        "Coaster (sidecar.top) to use it across Nostr.",
      ],
    ],
    true,
  );
  drawList(
    c,
    318,
    listTop,
    "KEEP IT SAFE",
    encrypted
      ? [
          ["Your password is not printed on this card."],
          ["Keep the password somewhere separate,", "like a password manager."],
          ["Without the password this card can't", "restore your account. Lose both and it's", "gone for good."],
          ["Anyone with this card and the password", "can sign in as you."],
        ]
      : [
          ["Anyone who sees or photographs this", "card can sign in as you."],
          ["The key can't be changed or canceled."],
          ["Words With Zaps keeps no copy and can't", "recover your account."],
          ["Store it like a passport. Never send it", "by email or chat."],
        ],
    false,
  );

  // Footer
  c.stroke(MUTED).lineWidth(0.5).line(MARGIN, 738, right, 738);
  c.fill(MUTED).centered(754, "WORDS WITH ZAPS  -  WORDSWITHZAPS.TOP", 8, F_COURIER);

  const stream = c.toString();
  const streamLength = new TextEncoder().encode(stream).length;
  const font = (base: string) =>
    `<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`;
  return assemble([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
      `/Resources << /Font << /${F_COURIER} 5 0 R /${F_COURIER_BOLD} 6 0 R /${F_HELV} 7 0 R /${F_HELV_BOLD} 8 0 R >> >> ` +
      "/Contents 4 0 R >>",
    `<< /Length ${streamLength} >>\nstream\n${stream}\nendstream`,
    font("Courier"),
    font("Courier-Bold"),
    font("Helvetica"),
    font("Helvetica-Bold"),
    `<< /Title (${esc(encrypted ? "Words With Zaps encrypted key card" : "Words With Zaps key card")}) /Creator (Words With Zaps) >>`,
  ]);
}

/**
 * Keeps the two variants distinguishable side by side in a Downloads folder:
 * the plain one is the account in the clear.
 */
export function backupSheetFilename(npub: string, encrypted: boolean): string {
  return `wordswithzaps-${encrypted ? "encrypted-key" : "key"}-${ascii(npub).slice(0, 12)}.pdf`;
}

interface SaveFilePickerWindow {
  showSaveFilePicker?: (opts: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
}

/**
 * Saves the file. Where the browser can ask where to save, it does, so the key
 * doesn't land in a synced Downloads folder by default. Resolves false if the
 * user cancels the save dialog.
 */
export async function saveBlob(blob: Blob, filename: string): Promise<boolean> {
  const picker = (window as unknown as SaveFilePickerWindow).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({
        suggestedName: filename,
        types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return false;
      // Any other failure: fall back to a normal download.
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
