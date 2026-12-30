/**
 * Game links (`/g/<code>`, `/?gameId=…`) and invite links (`/with/<who>`)
 * opened by a link-preview fetcher get the game's card, or the inviter's name,
 * in their Open Graph tags (see api/game-preview.ts). `/with` alone gets its own
 * title. Everyone else, and every other path, passes straight through to the static app.
 */
import { next, rewrite } from "@vercel/functions";
import { gameIdFromUrl, isPreviewBot } from "./api/_lib/gamePreview.js";
import { inviterInUrl, isNewInvitePath } from "./src/utils/invite.js";

export const config = { matcher: ["/", "/g/:code", "/with", "/with/", "/with/:who"] };

export default function middleware(request: Request): Response {
  try {
    const gameId = gameIdFromUrl(request.url);
    const url = new URL(request.url);
    // Empty for `/with`, where someone makes their own invite.
    const inviter = isNewInvitePath(url.pathname) ? "" : inviterInUrl(url);
    if ((!gameId && inviter === null) || !isPreviewBot(request.headers.get("user-agent"))) return next();
    const target = new URL("/api/game-preview", request.url);
    if (inviter !== null) target.searchParams.set("with", inviter);
    else if (gameId) target.searchParams.set("gameId", gameId);
    return rewrite(target);
  } catch {
    return next();
  }
}
