import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REPORTS_PER_VISITOR, sendBugReport } from "../../api/_lib/bugReport";

const MAIL = { key: "re_test", to: "owner@example.com", from: "WWZ <bugs@example.com>" };
const NPUB = `npub1${"q".repeat(58)}`;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1, 2, 3]);

let visitor = 0;
let sent: { url: string; init: RequestInit; body: Record<string, unknown> }[];
let status = 200;

function report(fields: Record<string, string | Blob>, headers: Record<string, string> = {}) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return new Request("https://wwz.test/api/bug-report", {
    method: "POST",
    body,
    headers: { "x-real-ip": `10.0.0.${visitor}`, "sec-fetch-site": "same-origin", ...headers },
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2027, 0, 1) + ++visitor * 7_200_000 });
  sent = [];
  status = 200;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ url, init, body: JSON.parse(String(init.body)) });
    return new Response("{}", { status });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("bug reports", () => {
  it("emails an anonymous report with nothing about the sender", async () => {
    const res = await sendBugReport(report({ text: "The board\nvanished", details: "Version: 2.0.0" }), MAIL);
    expect(res.status).toBe(200);
    expect(sent[0].url).toBe("https://api.resend.com/emails");
    expect(sent[0].body).toEqual({
      from: MAIL.from,
      to: [MAIL.to],
      subject: "Bug report: The board vanished",
      text: "The board\nvanished\n\n—\n\nFrom: Anonymous\n\nVersion: 2.0.0",
    });
    expect(String(sent[0].init.body)).not.toContain("10.0.0.");
  });

  it("adds an npub only when it's given, and says it isn't verified", async () => {
    await sendBugReport(report({ text: "Hi", npub: NPUB }), MAIL);
    expect(sent[0].body.text).toContain(`${NPUB}\n(not verified)`);
    expect((await sendBugReport(report({ text: "Hi", npub: "npub1nope" }), MAIL)).status).toBe(400);
    expect(sent).toHaveLength(1);
  });

  it("attaches a real picture and refuses anything else", async () => {
    await sendBugReport(report({ text: "Hi", picture: new Blob([PNG]) }), MAIL);
    expect(sent[0].body.attachments).toEqual([
      { filename: "screenshot.png", content: btoa(String.fromCharCode(...PNG)) },
    ]);
    const fake = report({ text: "Hi", picture: new Blob(["<script>"], { type: "image/png" }) });
    expect((await sendBugReport(fake, MAIL)).status).toBe(400);
  });

  it("drops what a bot sends, and refuses other sites and empty reports", async () => {
    expect((await sendBugReport(report({ text: "Buy", website: "spam.example" }), MAIL)).status).toBe(200);
    expect((await sendBugReport(report({ text: "Hi" }, { "sec-fetch-site": "cross-site" }), MAIL)).status).toBe(403);
    expect((await sendBugReport(report({ text: "  " }), MAIL)).status).toBe(400);
    expect((await sendBugReport(report({ text: "Hi" }), { ...MAIL, key: undefined })).status).toBe(503);
    expect(sent).toHaveLength(0);
  });

  it("limits each visitor, and doesn't count a report that failed", async () => {
    status = 500;
    expect((await sendBugReport(report({ text: "Hi" }), MAIL)).status).toBe(502);
    status = 200;
    for (let i = 0; i < REPORTS_PER_VISITOR; i++) {
      expect((await sendBugReport(report({ text: "Hi" }), MAIL)).status).toBe(200);
    }
    expect((await sendBugReport(report({ text: "Hi" }), MAIL)).status).toBe(429);
    vi.advanceTimersByTime(3_600_000);
    expect((await sendBugReport(report({ text: "Hi" }), MAIL)).status).toBe(200);
  });
});
