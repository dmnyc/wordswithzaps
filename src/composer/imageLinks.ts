/**
 * Image and video links in a composer. One can become an attachment, with a
 * thumbnail and a description; it's offered, never done for you. Ported from
 * ZapCooking's composerMedia.
 */
import { mediaKind } from "../utils/noteContent";

/** Every image or video link in the text, repeats included. */
export function attachableLinks(text: string): string[] {
  return text.split(/\s+/).filter((word) => mediaKind(word) !== null);
}

/** The text without the first such `url`, or null when it's no longer there. */
export function withoutLink(text: string, url: string): string | null {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const words = lines[i].split(/(\s+)/);
    const at = words.indexOf(url);
    if (at < 0) continue;
    // With the space before it, or after it when it comes first.
    words.splice(at > 0 ? at - 1 : 0, 2);
    const line = words.join("");
    if (line.trim()) lines[i] = line.trimEnd();
    // A link set apart by blank lines takes one of them along.
    else lines.splice(i, i > 0 && !lines[i - 1].trim() && lines[i + 1]?.trim() === "" ? 2 : 1);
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
  video?: boolean;
}

const LOAD_TIMEOUT_MS = 15_000;

const MIME: Record<string, string> = {
  jpg: "image/jpeg",
  svg: "image/svg+xml",
  mov: "video/quicktime",
  m4v: "video/mp4",
};

/** Look at the picture or video behind a link. Throws when it doesn't load. */
export function loadLink(url: string): Promise<LinkedImage> {
  const video = mediaKind(url) === "video";
  return new Promise((resolve, reject) => {
    const settle = (work: () => void) => {
      clearTimeout(timer);
      media.onload = media.onerror = null;
      if (media instanceof HTMLVideoElement) media.onloadedmetadata = null;
      work();
    };
    const fail = () =>
      settle(() => reject(new Error(`That ${video ? "video" : "image"} didn't load, so it's still a link.`)));
    const done = (width: number, height: number) =>
      settle(() => {
        const name = new URL(url).pathname.split("/").pop() ?? "";
        const ext = name.split(".").pop()!.toLowerCase();
        resolve({
          url,
          preview: url,
          width,
          height,
          name,
          alt: "",
          mime: MIME[ext] ?? `${video ? "video" : "image"}/${ext}`,
          ...(video ? { video } : {}),
        });
      });
    const media = video ? document.createElement("video") : new Image();
    const timer = setTimeout(fail, LOAD_TIMEOUT_MS);
    media.onerror = fail;
    if (media instanceof HTMLVideoElement) {
      media.preload = "metadata";
      media.onloadedmetadata = () => done(media.videoWidth, media.videoHeight);
    } else {
      media.referrerPolicy = "no-referrer";
      media.onload = () => done(media.naturalWidth, media.naturalHeight);
    }
    media.src = url;
  });
}
