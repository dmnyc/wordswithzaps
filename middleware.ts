/**
 * Game links (`/g/<code>`, `/?gameId=…`) opened by a link-preview fetcher get the game's
 * card in their Open Graph tags (see api/game-preview.ts). Everyone else,
 * and every other path, passes straight through to the static app.
 */
import { next, rewrite } from "@vercel/functions";
import { gameIdFromUrl, isPreviewBot } from "./api/_lib/gamePreview.js";

export const config = { matcher: ["/", "/g/:code"] };

export default function middleware(request: Request): Response {
  try {
    const gameId = gameIdFromUrl(request.url);
    if (!gameId || !isPreviewBot(request.headers.get("user-agent"))) return next();
    const target = new URL("/api/game-preview", request.url);
    target.searchParams.set("gameId", gameId);
    return rewrite(target);
  } catch {
    return next();
  }
}
