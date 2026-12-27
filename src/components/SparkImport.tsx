import type { ReactNode } from "react";
import "./SparkImport.css";

/**
 * Names as each app shows them, checked in their source on 2026-12-27. Wallet of
 * Satoshi isn't open source and documents no way to see the words again.
 */
const GUIDES: { app: string; steps: ReactNode[]; note?: string }[] = [
  {
    app: "Primal",
    steps: [
      <>
        In the Primal app, open <b>Settings</b>, then <b>Wallet</b>.
      </>,
      <>
        Tap <b>Backup wallet</b> or <b>Back Up Wallet Now</b>.
      </>,
      <>
        Tap <b>I understand, backup wallet</b>.
      </>,
      <>Write down the words in order, then enter them above.</>,
    ],
    note: "No backup option? Then that wallet isn't on Spark.",
  },
  {
    app: "Wallet of Satoshi",
    steps: [
      <>
        Find the 12 words you saved when you set up your <b>self-custody</b>{" "}
        wallet.
      </>,
      <>Enter them above, in order.</>,
    ],
    note: "Wallets with an email login have no recovery phrase.",
  },
  {
    app: "Blitz",
    steps: [
      <>
        In Blitz, open <b>Settings</b>, then <b>Backup wallet</b>.
      </>,
      <>
        Check the box and tap <b>Continue</b>.
      </>,
      <>Write down the words in order, then enter them above.</>,
    ],
  },
  {
    app: "Zap Cooking or Wisp",
    steps: [
      <>
        Open <b>Wallet</b>, then its settings (the gear).
      </>,
      <>Choose the recovery phrase option.</>,
      <>Write down the words in order, then enter them above.</>,
    ],
  },
  {
    app: "Another Breez Spark wallet",
    steps: [
      <>Find the recovery or seed phrase in its wallet settings.</>,
      <>Write down the words in order, then enter them above.</>,
    ],
    note: "Other kinds of wallets will open empty here.",
  },
];

/** Brings in a Spark wallet from another app by its recovery phrase. */
export function SparkImport({
  phrase,
  onPhrase,
  error,
  loading,
  onImport,
}: {
  phrase: string;
  onPhrase: (phrase: string) => void;
  error: string | null;
  loading: boolean;
  onImport: () => void;
}) {
  return (
    <>
      <h2>Import a Spark Wallet</h2>
      <p className="wallet-hint spark-import-hint">
        Enter your recovery phrase.
      </p>
      <textarea
        className="wallet-input"
        aria-label="Recovery phrase"
        placeholder="word1 word2 word3 ..."
        value={phrase}
        onChange={(e) => onPhrase(e.target.value)}
        rows={3}
        // Browsers can send spell-checked text to a server.
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
      />
      {error && (
        <div className="wallet-error spark-import-error" role="alert">
          {error}
        </div>
      )}
      <div className="wallet-actions stretch">
        <button
          className="wallet-btn primary"
          onClick={onImport}
          disabled={!phrase.trim() || loading}
        >
          {loading ? "Importing..." : "Import Wallet"}
        </button>
      </div>

      <h3 className="spark-import-heading">Where to find your phrase</h3>
      <div className="spark-import-guides">
        {GUIDES.map(({ app, steps, note }, i) => (
          <details key={app} className="spark-import-guide" name="spark-import" open={i === 0}>
            <summary>{app}</summary>
            <ol>
              {steps.map((step, n) => (
                <li key={n}>{step}</li>
              ))}
            </ol>
            {note && <p>{note}</p>}
          </details>
        ))}
      </div>
      <p className="spark-import-note">
        Both apps will share one wallet and balance. Anyone with these words can
        spend your sats, so never share them.
      </p>
    </>
  );
}

export default SparkImport;
