/** POST /api/bug-report : emails a player's bug report. */
import { sendBugReport } from "./_lib/bugReport.js";

declare const process: { env: Record<string, string | undefined> };

export const config = { runtime: "nodejs", maxDuration: 20 };

export function POST(request: Request): Promise<Response> {
  return sendBugReport(request, {
    key: process.env.RESEND_API_KEY,
    to: process.env.BUG_REPORTS_TO,
    from: process.env.BUG_REPORTS_FROM,
  });
}
