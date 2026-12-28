/**
 * Changing your own profile (kind 0). It's one event, so a save replaces all
 * of it: every edit starts from the newest version your relays have, changes
 * only what was asked, and signs nothing when that version can't be read. The
 * replaced one is kept on this device and listed under Edit Profile.
 */
import { getGameLabel } from "../utils/gameLabel";
import { getCurrentUser } from "./client";
import { restoreVersion, scanVersions, type RecoveryScan } from "./lazarus/recovery";
import { getCachedProfile } from "./profiles";

export type ProfileFields = Record<string, unknown>;

const EDITABLE = [
  "name",
  "display_name",
  "about",
  "picture",
  "banner",
  "nip05",
  "website",
  "lud16",
] as const;
/** Only the fields to change; "" takes one out. */
export type ProfileUpdates = Partial<Record<(typeof EDITABLE)[number], string>>;

const UNREADABLE = "Couldn't read your profile, so nothing was changed. Try again.";

/** Once one relay has answered, how long the others get. */
const GRACE_MS = 3000;

function fieldsOf(content: string): ProfileFields | null {
  try {
    const parsed: unknown = JSON.parse(content);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as ProfileFields)
      : null;
  } catch {
    return null;
  }
}

/** `fields` with `updates` applied and everything else kept. */
export function withUpdates(fields: ProfileFields, updates: ProfileUpdates): ProfileFields {
  const next = { ...fields };
  for (const key of EDITABLE) {
    const value = updates[key]?.trim();
    if (value === undefined) continue;
    // The old spelling some apps still read; left alone it would disagree.
    const names = key === "display_name" && "displayName" in next ? [key, "displayName"] : [key];
    for (const name of names) {
      if (value) next[name] = value;
      else delete next[name];
    }
  }
  return next;
}

/** What `after` changes compared with `before`. */
export function changedFields(
  before: Required<ProfileUpdates>,
  after: Required<ProfileUpdates>,
): ProfileUpdates {
  return Object.fromEntries(
    EDITABLE.filter((key) => before[key].trim() !== after[key].trim()).map((key) => [key, after[key]]),
  );
}

export interface OwnProfile {
  scan: RecoveryScan;
  /** null when you have no profile yet. */
  fields: ProfileFields | null;
}

/** Your newest profile. Throws unless it was read, or relays say there is none. */
export async function readOwnProfile(pubkey: string): Promise<OwnProfile> {
  const scan = await scanVersions(0, pubkey, { graceMs: GRACE_MS });
  const current = scan.current?.event;
  if (!current) {
    // None on your own relays, and not one we've already seen elsewhere.
    if (!scan.currentConfirmed || getCachedProfile(pubkey)) throw new Error(UNREADABLE);
    return { scan, fields: null };
  }
  const fields = fieldsOf(current.content);
  if (!fields) throw new Error(UNREADABLE);
  return { scan, fields };
}

async function editOwnProfile(
  change: (fields: ProfileFields | null) => ProfileFields,
  onStep?: (step: string) => void,
): Promise<void> {
  const pubkey = getCurrentUser()?.pubkey;
  if (!pubkey) throw new Error("Must be logged in to update profile");
  onStep?.("Reading your profile…");
  // Twice at most: a profile that changed in between is read again, and the
  // edit goes on top of the newer one.
  for (let attempt = 0; attempt < 2; attempt++) {
    const { scan, fields } = await readOwnProfile(pubkey);
    if (!scan.currentConfirmed) break;
    const current = scan.current?.event;
    const content = JSON.stringify(change(fields));
    if (current?.content === content) return;
    const draft = current ?? { kind: 0, pubkey, tags: [], created_at: 0, id: "", sig: "", content };
    const result = await restoreVersion(scan, { ...draft, content }, current, onStep, {
      graceMs: GRACE_MS,
    });
    if (result.status === "restored") return;
    if (result.status === "unconfirmed") break;
  }
  throw new Error("Your relays didn't answer, so nothing was changed. Try again.");
}

/** Change some fields of your profile. */
export function updateProfile(
  updates: ProfileUpdates,
  onStep?: (step: string) => void,
): Promise<void> {
  return editOwnProfile((fields) => withUpdates(fields ?? {}, updates), onStep);
}

/** Change only the Lightning address. Someone with no profile gets a basic one. */
export function updateProfileLightningAddress(lud16: string): Promise<void> {
  return editOwnProfile((fields) =>
    withUpdates(
      fields ?? {
        display_name: getGameLabel(getCurrentUser()?.pubkey ?? ""),
        about: "Words With Zaps player",
        picture: "https://www.wordswithzaps.top/assets/default-avatar.png",
        banner: "https://www.wordswithzaps.top/assets/default-banner.png",
        website: "https://wordswithzaps.top",
      },
      { lud16 },
    ),
  );
}
