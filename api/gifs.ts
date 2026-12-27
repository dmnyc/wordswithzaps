/** GET /api/gifs?q=&offset= : a page of GIFs for the game thread's picker. */
import { searchGifs } from "./_lib/gifs.js";

declare const process: { env: Record<string, string | undefined> };

export const config = { runtime: "nodejs", maxDuration: 10 };

export function GET(request: Request): Promise<Response> {
  return searchGifs(request, process.env.GIFS_NOSTR_BUILD_API_KEY);
}
