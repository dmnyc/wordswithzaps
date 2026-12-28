/**
 * Game links (`/g/<code>`, `/?gameId=…`) and invite links (`/with/<who>`)
 * opened by a link-preview fetcher get the game's card, or the inviter's name,
 * in their Open Graph tags (see api/game-preview.ts). Everyone else,
 * and every other path, passes straight through to the static app.
 */
import { next, rewrite } from "@vercel/functions";
import { gameIdFromUrl, isPreviewBot } from "./api/_lib/gamePreview.js";
import { inviterInUrl } from "./src/utils/invite.js";

export const config = { matcher: ["/", "/g/:code", "/with/:who"] };

export default function middleware(request: Request): Response {
  try {
    const gameId = gameIdFromUrl(request.url);
    const inviter = inviterInUrl(new URL(request.url));
    if ((!gameId && !inviter) || !isPreviewBot(request.headers.get("user-agent"))) return next();
    const target = new URL("/api/game-preview", request.url);
    if (inviter) target.searchParams.set("with", inviter);
    else if (gameId) target.searchParams.set("gameId", gameId);
    return rewrite(target);
  } catch {
    return next();
  }
}
