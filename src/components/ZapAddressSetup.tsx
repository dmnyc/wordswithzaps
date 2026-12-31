import { useEffect, useRef, useState } from "react";
import { getCurrentUser } from "../nostr/client";
import { updateProfileLightningAddress } from "../nostr/profileEdit";
import { getCachedProfile } from "../nostr/profiles";
import { readZapProfile } from "../nostr/zapAddress";
import { addressNameIdeas, toAddressName } from "../utils/addressName";
import { getGameLabel } from "../utils/gameLabel";
import {
  checkLightningAddressAvailable,
  refreshSparkLightningAddress,
  registerLightningAddress,
} from "../wallet/spark";
import BreakableAddress from "./BreakableAddress";

interface ZapAddressSetupProps {
  /** The wallet's address, or null to pick a @breez.tips one. */
  walletAddress: string | null;
  onRegistered?: (address: string) => void;
  onPublished: (address: string) => void;
  onSkip: () => void;
}

const same = (a: string | null, b: string | null) => a?.toLowerCase() === b?.toLowerCase();

/**
 * The step after getting a wallet: pick its Lightning address and publish it,
 * with one button. Until it's published, nobody can zap this player.
 */
export default function ZapAddressSetup({
  walletAddress,
  onRegistered,
  onPublished,
  onSkip,
}: ZapAddressSetupProps) {
  const pubkey = getCurrentUser()?.pubkey ?? "";
  const [registered, setRegistered] = useState<string | null>(null);
  const address = registered ?? walletAddress;
  const [name, setName] = useState("");
  const [available, setAvailable] = useState<boolean | null>(null);
  const [suggesting, setSuggesting] = useState(!walletAddress);
  // The address on the profile; undefined until it has been read.
  const [published, setPublished] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const typed = useRef(false);

  // Fill in the player's own name, or the closest one that's free.
  useEffect(() => {
    let stopped = false;
    void (async () => {
      const profile = await readZapProfile(pubkey).catch(() => null);
      if (stopped) return;
      if (profile) setPublished(profile.address);
      if (walletAddress) return;
      // An imported wallet may turn out to have one already.
      const existing = await refreshSparkLightningAddress();
      if (stopped) return;
      if (existing) {
        setRegistered(existing);
        return;
      }
      const known = profile?.fields ?? getCachedProfile(pubkey);
      const names = known as { name?: unknown; display_name?: unknown } | null;
      const ideas = addressNameIdeas([names?.name, names?.display_name], getGameLabel(pubkey));
      for (const idea of ideas) {
        const free = await checkLightningAddressAvailable(idea).catch(() => null);
        if (stopped || typed.current) return;
        if (free === null) break;
        if (free) {
          setName(idea);
          setAvailable(true);
          break;
        }
      }
      if (!stopped) setSuggesting(false);
    })();
    return () => {
      stopped = true;
    };
  }, [pubkey, walletAddress]);

  // A typed name is checked once the typing stops.
  useEffect(() => {
    if (!typed.current || address || !name) return;
    let stopped = false;
    const timer = setTimeout(() => {
      checkLightningAddressAvailable(name)
        .then((free) => !stopped && setAvailable(free))
        .catch(() => !stopped && setError("Couldn't check that name. Try again."));
    }, 400);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [name, address]);

  const publish = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    let mine = address;
    try {
      let current = published;
      if (current === undefined) {
        current = (await readZapProfile(pubkey)).address;
        setPublished(current);
        // They haven't seen that this replaces an address: show it first.
        if (current && !same(current, mine)) return;
      }
      if (!mine) {
        mine = await registerLightningAddress(name);
        setRegistered(mine);
        onRegistered?.(mine);
      }
      await updateProfileLightningAddress(mine);
      onPublished(mine);
    } catch (e) {
      const reason = e instanceof Error ? e.message : "Something went wrong.";
      setError(mine ? `Not published yet, so you can\u2019t get zapped. ${reason}` : reason);
    } finally {
      setBusy(false);
    }
  };

  const replaces = published && !same(published, address) ? published : null;
  const canPublish = Boolean(address || (name && available));

  return (
    <div className="wallet-settings-overlay t-overlay-in">
      <form
        className="wallet-settings-modal t-overlay-panel-in zap-address-setup"
        role="dialog"
        aria-modal="true"
        aria-labelledby="zap-address-title"
        onSubmit={(e) => {
          e.preventDefault();
          if (canPublish) void publish();
        }}
      >
        <h2 id="zap-address-title">
          {replaces ? "Zaps go to another wallet" : "You can\u2019t get zapped yet"}
        </h2>
        <p className="zap-address-why">
          {replaces ? (
            <>
              Your profile says{" "}
              <strong>
                <BreakableAddress address={replaces} />
              </strong>
              . Publish this wallet&rsquo;s address to get zaps here.
            </>
          ) : (
            "Publish your Lightning address so people can zap you."
          )}
        </p>

        {address ? (
          <p className="zap-address-mine">
            <BreakableAddress address={address} />
          </p>
        ) : (
          <>
            <div className="ln-address-input-row">
              <input
                type="text"
                className="ln-address-input"
                placeholder={suggesting ? "Finding a name\u2026" : "yourname"}
                aria-label="Name for your Lightning address"
                value={name}
                onChange={(e) => {
                  typed.current = true;
                  setSuggesting(false);
                  setAvailable(null);
                  setError(null);
                  setName(toAddressName(e.target.value));
                }}
                disabled={busy}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
              <span className="ln-address-domain">@breez.tips</span>
            </div>
            <span
              className={`ln-address-status ${available === null ? "checking" : available ? "available" : "taken"}`}
              role="status"
            >
              {name ? (available === null ? "Checking..." : available ? "Available!" : "Already taken") : "\u00a0"}
            </span>
          </>
        )}

        {error && <div className="wallet-error">{error}</div>}

        <button type="submit" className="wallet-btn primary" disabled={busy || !canPublish}>
          {busy ? "Publishing..." : replaces ? "Publish this address" : "Publish and get zapped"}
        </button>
        <button type="button" className="zap-address-skip" onClick={onSkip} disabled={busy}>
          {replaces ? "Keep my other address" : "Later"}
        </button>
      </form>
    </div>
  );
}
