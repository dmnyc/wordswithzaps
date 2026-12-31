import type { NDKSigner } from "@nostr-dev-kit/ndk";
import { BACKUP_BLOSSOM_SERVER, DEFAULT_BLOSSOM_SERVER, uploadToBlossom } from "../nostr/blossom";
import { canvasReadbackWorks } from "../utils/canvasReadback";
import { tileAvatarDataUrl, type TileStyle } from "./styles";

export type Avatar =
  | { kind: "tile"; style: TileStyle }
  /** Already cropped and small. */
  | { kind: "photo"; dataUrl: string }
  /** Already online: linked, not uploaded. */
  | { kind: "gif"; url: string };

/** For browsers that won't let a site read back what it drew. */
const PLAIN_PICTURE = "https://www.wordswithzaps.top/assets/default-avatar.png";

export const previewOf = (avatar: Avatar, name: string): string =>
  avatar.kind === "tile"
    ? tileAvatarDataUrl(avatar.style, name)
    : avatar.kind === "photo"
      ? avatar.dataUrl
      : avatar.url;

function blobOf(dataUrl: string): Blob {
  const [head, data] = dataUrl.split(",");
  const type = /^data:([^;]+)/.exec(head)?.[1] ?? "image/png";
  return new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type });
}

/** Puts a picture online and gives its address. `signer`: for an account not signed in yet. */
export async function publishAvatar(
  avatar: Avatar,
  name: string,
  options: { signer?: NDKSigner; serverMs?: number } = {},
): Promise<string> {
  if (avatar.kind === "gif") return avatar.url;
  if (avatar.kind === "tile" && !canvasReadbackWorks()) return PLAIN_PICTURE;
  const { url } = await uploadToBlossom(blobOf(previewOf(avatar, name)), {
    ...options,
    servers: [DEFAULT_BLOSSOM_SERVER, BACKUP_BLOSSOM_SERVER],
    description: "Upload profile picture",
  });
  return url;
}
