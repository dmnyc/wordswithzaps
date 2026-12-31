/**
 * Everything a new player needs to be zapped, from one button: a wallet, its
 * backup, a Lightning address, and that address on their profile. Each step
 * that's already done is skipped, so trying again picks up where it stopped.
 */
import { getNewProfile, publishNewProfile } from "../nostr/newProfile";
import { updateProfileLightningAddress } from "../nostr/profileEdit";
import { getCachedProfile } from "../nostr/profiles";
import { noteZapAddress } from "../stores/zapAddressStore";
import { addressNameIdeas } from "../utils/addressName";
import { getGameLabel } from "../utils/gameLabel";
import {
  checkLightningAddressAvailable,
  refreshSparkLightningAddress,
  registerLightningAddress,
} from "./spark";
import { backupSparkToNostr } from "./spark/backup";
import { getBackupConfirmed, setBackupConfirmed } from "./spark/storage";

async function pickAddress(pubkey: string): Promise<string> {
  const existing = await refreshSparkLightningAddress();
  if (existing) return existing;
  const profile = getCachedProfile(pubkey);
  const base = addressNameIdeas([profile?.name, profile?.displayName], getGameLabel(pubkey));
  // A common name can have all its variations taken too.
  const digits = () => String(100 + Math.floor(Math.random() * 900));
  const ideas = [...base, `${base[0].slice(0, 20)}${digits()}`, `${base[0].slice(0, 20)}${digits()}`];
  for (const idea of ideas) {
    if (await checkLightningAddressAvailable(idea)) return registerLightningAddress(idea);
  }
  throw new Error("Couldn't find a free address. Try again.");
}

export async function turnOnZaps(
  pubkey: string,
  {
    hasWallet,
    createWallet,
    onStep,
  }: { hasWallet: boolean; createWallet: () => Promise<unknown>; onStep: (step: string) => void },
): Promise<string> {
  if (!hasWallet) {
    onStep("Creating your wallet…");
    await createWallet();
  }
  if (getBackupConfirmed(pubkey) !== true) {
    onStep("Backing it up…");
    // Not a reason to stop: the wallet screen asks for a backup until there is one.
    await backupSparkToNostr(pubkey)
      .then(() => setBackupConfirmed(pubkey, true))
      .catch((err) => console.warn("[TurnOnZaps] No backup yet:", err));
  }
  onStep("Picking your address…");
  const address = await pickAddress(pubkey);
  onStep("Updating your profile…");
  // Adding the address first would publish a profile without their name.
  const waiting = getNewProfile(pubkey);
  if (waiting && !waiting.named && (await publishNewProfile(pubkey)) === "unpublished") {
    throw new Error("Your profile isn't published yet. Try again.");
  }
  await updateProfileLightningAddress(address);
  noteZapAddress(pubkey, address);
  return address;
}

const REMIND_PREFIX = "wwz_zap_reminder_";

/** Skipped at sign-up: ask once more, after their first move. */
export function remindAboutZaps(pubkey: string): void {
  try {
    localStorage.setItem(REMIND_PREFIX + pubkey, "1");
  } catch {
    // storage blocked: the lobby still asks
  }
}

/** Whether to ask again now. Only ever true once. */
export function takeZapReminder(pubkey: string): boolean {
  try {
    const due = localStorage.getItem(REMIND_PREFIX + pubkey) === "1";
    if (due) localStorage.removeItem(REMIND_PREFIX + pubkey);
    return due;
  } catch {
    return false;
  }
}
