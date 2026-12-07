import { useState } from "react";

export const DEFAULT_AVATAR_URL = "/assets/default-avatar.png";

function normalizeAvatarSrc(src?: string | null): string | null {
  if (!src) return null;
  const trimmed = src.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("data:image/") ||
    trimmed.startsWith("/")
  ) {
    return trimmed;
  }
  return null;
}

interface UserAvatarProps {
  src?: string | null;
  alt?: string;
  className?: string;
}

export function UserAvatar({ src, alt = "", className }: UserAvatarProps) {
  const normalized = normalizeAvatarSrc(src);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const isFailed = normalized !== null && failedSrc === normalized;
  const effectiveSrc =
    !normalized || isFailed ? DEFAULT_AVATAR_URL : normalized;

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
