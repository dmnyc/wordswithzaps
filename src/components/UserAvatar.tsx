import { useState } from "react";
import { useStealth } from "../settings/theme";
import { isGifUrl } from "../utils/noteContent";
import { secureImageUrl } from "../utils/secureUrl";

export const DEFAULT_AVATAR_URL = "/assets/default-avatar.png";

function normalizeAvatarSrc(src?: string | null): string | null {
  return secureImageUrl(src) ?? null;
}

interface UserAvatarProps {
  src?: string | null;
  alt?: string;
  className?: string;
}

export function UserAvatar({ src, alt = "", className }: UserAvatarProps) {
  const normalized = normalizeAvatarSrc(src);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const stealth = useStealth();
  const isFailed = normalized !== null && failedSrc === normalized;
  const effectiveSrc =
    !normalized || isFailed || (stealth && isGifUrl(normalized)) ? DEFAULT_AVATAR_URL : normalized;

  return (
    <img
      src={effectiveSrc}
      alt={alt}
      className={className}
      onError={() => {
        if (normalized && effectiveSrc !== DEFAULT_AVATAR_URL) {
          setFailedSrc(normalized);
        }
      }}
    />
  );
}

export default UserAvatar;
