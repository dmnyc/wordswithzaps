import { APP_VERSION, SHORT_COMMIT } from "../version";

export const BUG_TEXT_MAX = 4000;
/** The server's limit for the picture. */
const PICTURE_MAX = 4 * 1024 * 1024;

export interface BugReport {
  text: string;
  /** Only when the player chose to include it. */
  npub?: string;
  picture?: Blob;
  details: string;
  /** The hidden field that only bots fill in. */
  website?: string;
}

/** What's sent along with the description. The form shows exactly this. */
export function bugReportDetails(): string {
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches;
  return [
    `Version: ${APP_VERSION} (${SHORT_COMMIT})`,
    `Screen: ${window.innerWidth} × ${window.innerHeight}${standalone ? ", installed" : ""}`,
    `Browser: ${navigator.userAgent}`,
  ].join("\n");
}

/** Sends a report. Throws a message for the player. */
export async function sendBugReport(report: BugReport): Promise<void> {
  const form = new FormData();
  form.set("text", report.text.trim());
  form.set("details", report.details);
  if (report.npub) form.set("npub", report.npub);
  if (report.website) form.set("website", report.website);
  if (report.picture) {
    if (report.picture.size > PICTURE_MAX) throw new Error("That picture is too large (4 MB at most).");
    form.set("picture", report.picture, "screenshot");
  }
  let status = 0;
  try {
    status = (await fetch("/api/bug-report", { method: "POST", body: form })).status;
  } catch {
    /* offline: answered below */
  }
  if (status === 200) return;
  if (status === 429) throw new Error("That's a lot of reports. Try again in an hour.");
  throw new Error("Couldn't send it. Try again.");
}
