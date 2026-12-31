import { useRef, useState } from "react";
import { getCurrentUser } from "../nostr/client";
import {
  exchangeRizfulCode,
  RIZFUL_CODE_URL,
  RIZFUL_SIGNUP_URL,
} from "../wallet/nwc/rizful";

interface RizfulSetupProps {
  /** Connects the wallet; throws when it can't. */
  onConnect: (uri: string) => Promise<void>;
}

/** Sign up at Rizful, get a one-time code, paste it. */
export default function RizfulSetup({ onConnect }: RizfulSetupProps) {
  const [code, setCode] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A code works once, so what it bought is kept for another try.
  const bought = useRef<{ code: string; uri: string } | null>(null);

  const connect = async () => {
    const pubkey = getCurrentUser()?.pubkey;
    const value = code.trim();
    if (!pubkey || !value || connecting) return;
    setConnecting(true);
    setError(null);
    try {
      if (bought.current?.code !== value) {
        bought.current = { code: value, uri: await exchangeRizfulCode(value, pubkey) };
      }
      await onConnect(bought.current.uri);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't connect that wallet");
      setConnecting(false);
    }
  };

  return (
    <form
      className="rizful-setup"
      onSubmit={(e) => {
        e.preventDefault();
        void connect();
      }}
    >
      <h2>Start with Rizful</h2>
      <p className="wallet-hint">
        A hosted Lightning wallet, ready in about a minute. You&rsquo;ll need an email address.
      </p>
      <a className="wallet-btn secondary" href={RIZFUL_SIGNUP_URL} target="_blank" rel="noopener noreferrer">
        Create a Rizful account
      </a>
      <a className="wallet-btn secondary" href={RIZFUL_CODE_URL} target="_blank" rel="noopener noreferrer">
        Get your one-time code
      </a>
      <input
        type="text"
        className="wallet-input"
        placeholder="Paste your one-time code"
        aria-label="One-time code from Rizful"
        value={code}
        onChange={(e) => {
          setCode(e.target.value);
          setError(null);
        }}
        disabled={connecting}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
      />
      {error && <div className="wallet-error">{error}</div>}
      <button type="submit" className="wallet-btn primary" disabled={connecting || !code.trim()}>
        {connecting ? "Connecting..." : "Connect Wallet"}
      </button>
      <p className="wallet-hint rizful-note">
        Run by{" "}
        <a href="https://megalithic.me/" target="_blank" rel="noopener noreferrer">
          Megalith
        </a>
        . They hold the funds. You can switch to a non-custodial wallet later.
      </p>
    </form>
  );
}
