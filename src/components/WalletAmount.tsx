import { CURRENCIES, setCurrency, switchCurrency, useCurrency, type CurrencyCode } from "../settings/currency";
import { useFiat } from "../wallet/exchangeRates";

interface WalletAmountProps {
  /** Undefined while it isn't known. */
  sats: number | undefined;
  hidden: boolean;
}

/** The wallet's balance: tap it to switch between sats and a currency. */
export default function WalletAmount({ sats, hidden }: WalletAmountProps) {
  const currency = useCurrency();
  const fiat = useFiat(sats);
  const amount = sats === undefined ? "..." : sats.toLocaleString();
  const shown = fiat ?? amount;

  return (
    <>
      <button
        type="button"
        className={`wallet-hero-primary wallet-hero-switch${shown.length > 9 ? " long" : ""}`}
        onClick={switchCurrency}
        disabled={hidden || sats === undefined}
        title={currency === "SATS" ? "Show in your currency" : "Show in sats"}
      >
        {hidden ? (
          <span className="wallet-hero-amount masked">&bull;&bull;&bull;&bull;</span>
        ) : (
          <>
            {!fiat && <img src="/assets/bolt-yellow.svg" alt="" className="wallet-hero-bolt" />}
            <span className="wallet-hero-amount">{shown}</span>
          </>
        )}
      </button>
      {!hidden && (
        <span className="wallet-hero-secondary">{fiat ? `${amount} sats` : "sats"}</span>
      )}
    </>
  );
}

/** What the balance is shown in. */
export function CurrencyPicker() {
  const currency = useCurrency();
  return (
    <label className="currency-picker">
      <span aria-hidden="true">{currency}</span>
      <svg viewBox="0 0 12 12" aria-hidden="true">
        <path d="M2.5 4.5 6 8l3.5-3.5" />
      </svg>
      <select
        aria-label="Show balance in"
        value={currency}
        onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
      >
        {CURRENCIES.map(({ code, name }) => (
          <option key={code} value={code}>
            {name} ({code})
          </option>
        ))}
      </select>
    </label>
  );
}
