/**
 * Image links pasted into a composer. A link alone on its line can become an
 * attachment, with a thumbnail and a description; it's offered, never done
 * for you. Ported from ZapCooking's composerMedia.
 */
import { mediaKind } from "../utils/noteContent";

const tokensOf = (line: string) => line.trim().split(/\s+/).filter(Boolean);
/** A line of links only; with any other word it's a sentence, left alone. */
const isLinkLine = (tokens: string[]) =>
  tokens.length > 0 && tokens.every((t) => /^https?:\/\/\S+$/i.test(t));

/** Every image link on a line of links only, repeats included. */
export function attachableImageLinks(text: string): string[] {
  return text.split("\n").flatMap((line) => {
    const tokens = tokensOf(line);
    return isLinkLine(tokens) ? tokens.filter((t) => mediaKind(t) === "image") : [];
  });
}

/** The text without the first such `url`, or null when it's no longer there. */
export function withoutImageLink(text: string, url: string): string | null {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const tokens = tokensOf(lines[i]);
    const at = isLinkLine(tokens) ? tokens.indexOf(url) : -1;
    if (at < 0) continue;
    tokens.splice(at, 1);
    if (tokens.length > 0) lines[i] = tokens.join(" ");
    else lines.splice(i, 1);
    const rest = lines.join("\n");
    return rest.trim() ? rest : "";
  }
  return null;
}

export interface LinkedImage {
  url: string;
  /** What to show while composing; may be smaller than `url`. */
  preview: string;
  width: number;
  height: number;
  name: string;
  alt: string;
  mime: string;
}

const LOAD_TIMEOUT_MS = 15_000;

/** Look at the picture behind a link. Throws when it doesn't load. */
export function loadImageLink(url: string): Promise<LinkedImage> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const fail = () => {
      clearTimeout(timer);
      img.onload = img.onerror = null;
      reject(new Error("That image didn't load, so it's still a link."));
    };
    const timer = setTimeout(fail, LOAD_TIMEOUT_MS);
    img.referrerPolicy = "no-referrer";
    img.onerror = fail;
    img.onload = () => {
      clearTimeout(timer);
      const name = new URL(url).pathname.split("/").pop() ?? "";
      const ext = name.split(".").pop()!.toLowerCase();
      resolve({
        url,
        preview: url,
        width: img.naturalWidth,
        height: img.naturalHeight,
        name,
        alt: "",
        mime: `image/${{ jpg: "jpeg", svg: "svg+xml" }[ext] ?? ext}`,
      });
    };
    img.src = url;
  });
}
