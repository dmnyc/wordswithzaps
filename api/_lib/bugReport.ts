/**
 * Emails a bug report through Resend. Nothing about the sender is stored,
 * logged, or added to the email beyond what the form showed them. The key and
 * the address it goes to stay here: in the page's code they'd be public.
 */
const RESEND_API = "https://api.resend.com/emails";
const TIMEOUT_MS = 12_000;
const TEXT_MAX = 4000;
const DETAILS_MAX = 600;
/** Vercel refuses a request over 4.5 MB, form fields included. */
const PICTURE_MAX = 4 * 1024 * 1024;
const NPUB = /^npub1[02-9ac-hj-np-z]{58}$/;

/** Allowed per hour, per server instance: from one visitor, and in all. */
export const REPORTS_PER_VISITOR = 5;
export const REPORTS_PER_HOUR = 30;
const HOUR_MS = 3_600_000;
let recent: { visitor: string; at: number }[] = [];

export interface MailSettings {
  key: string | undefined;
  to: string | undefined;
  /** Resend's own test sender when unset, which only reaches the account's owner. */
  from: string | undefined;
}

const reply = (status: number, body: object) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
const failed = (status: number, error: string) => reply(status, { error });

function overLimit(visitor: string, now: number): boolean {
  recent = recent.filter((r) => now - r.at < HOUR_MS);
  return (
    recent.length >= REPORTS_PER_HOUR ||
    recent.filter((r) => r.visitor === visitor).length >= REPORTS_PER_VISITOR
  );
}

/** What the bytes say the picture is, whatever its name or label claims. */
function pictureEnding(b: Uint8Array): "jpg" | "png" | "webp" | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b[0] === 0x89 && ascii(1, 4) === "PNG") return "png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  return null;
}

function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(out);
}

export async function sendBugReport(request: Request, mail: MailSettings): Promise<Response> {
  // Browsers say where a request comes from: other sites can't send reports.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return failed(403, "Not allowed");
  if (!mail.key || !mail.to) return failed(503, "Bug reports are not set up");
  if (Number(request.headers.get("content-length")) > PICTURE_MAX + 100_000) {
    return failed(413, "Too large");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return failed(400, "Unreadable report");
  }
  const field = (name: string, max: number) => {
    const value = form.get(name);
    // Forms arrive with Windows line endings.
    return typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim().slice(0, max) : "";
  };
  // People never see this field. A bot that fills it in is told all is well.
  if (field("website", 10)) return reply(200, { ok: true });

  const text = field("text", TEXT_MAX);
  if (!text) return failed(400, "Missing description");
  const npub = field("npub", 63);
  if (npub && !NPUB.test(npub)) return failed(400, "Unreadable npub");

  const picture = form.get("picture");
  let attachments: { filename: string; content: string }[] | undefined;
  if (picture && typeof picture !== "string") {
    if (picture.size > PICTURE_MAX) return failed(413, "Too large");
    const bytes = new Uint8Array(await picture.arrayBuffer());
    const ending = pictureEnding(bytes);
    if (!ending) return failed(400, "Unreadable picture");
    attachments = [{ filename: `screenshot.${ending}`, content: toBase64(bytes) }];
  }

  const visitor =
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ??
    "unknown";
  const now = Date.now();
  if (overLimit(visitor, now)) return failed(429, "Too many reports");
  const counted = { visitor, at: now };
  recent.push(counted);

  const firstLine = text.replace(/\s+/g, " ");
  const subject = `Bug report: ${Array.from(firstLine).slice(0, 70).join("")}`;
  // Anyone can type in anyone's npub, so the email says it isn't proof.
  const from = npub
    ? `${npub}\n(not verified) https://zap.cooking/user/${npub}`
    : "Anonymous";
  try {
    const res = await fetch(RESEND_API, {
      method: "POST",
      headers: { Authorization: `Bearer ${mail.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: mail.from || "Words With Zaps <onboarding@resend.dev>",
        to: [mail.to],
        subject,
        text: [text, "—", `From: ${from}`, field("details", DETAILS_MAX)].join("\n\n"),
        attachments,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) return reply(200, { ok: true });
  } catch {
    /* answered below */
  }
  recent = recent.filter((r) => r !== counted);
  return failed(502, "The report couldn't be sent");
}
