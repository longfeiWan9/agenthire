import type { ReactNode } from "react";
import type { WalletBalanceSnapshot } from "../src/ui/browser-wallet-balances.ts";

export function shortenAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** Full network name for the header pill and menu (Base Mainnet / Base Sepolia). */
export function walletNetworkName(
  chainId: number | null,
  label: string | null,
  compact: (chainId: number | null, label: string | null) => string,
): string {
  if (chainId === 8453) return "Base Mainnet";
  if (chainId === 84532) return "Base Sepolia";
  return compact(chainId, label);
}

export function balanceLine(
  label: "ETH" | "USDC",
  human: string | null,
  status: WalletBalanceSnapshot["status"],
): string {
  if (status === "loading") return `${label} …`;
  if (status === "unavailable") return `${label} unavailable`;
  if (status === "unsupported-network" && label === "USDC") return `${label} —`;
  if (human == null) return `${label} —`;
  return `${label} ${human}`;
}

export type WalletMenuCardProps = {
  readonly id: string;
  readonly short: string;
  readonly networkName: string;
  readonly wrongNetwork: boolean;
  readonly requiredLabel: string;
  readonly balances: WalletBalanceSnapshot;
  readonly scanUrl: string | null;
  readonly copied: boolean;
  readonly pending: boolean;
  readonly onCopy: () => void;
  readonly onSwitch: () => void;
  readonly onDisconnect: () => void;
  /** Payment Policies link (parent supplies next/link so this stays framework-free). */
  readonly policiesLink: ReactNode;
};

/** Presentational dropdown card; all state and wallet calls stay in the parent. */
export function WalletMenuCard(props: WalletMenuCardProps) {
  const { balances } = props;
  return (
    <div
      className="header-wallet-menu"
      id={props.id}
      role="dialog"
      aria-label="Wallet account"
      data-testid="header-wallet-menu"
    >
      <div className="header-wallet-identity">
        <div className="header-wallet-identity-row">
          <span className="header-wallet-short" data-testid="header-wallet-short">
            {props.short}
          </span>
          <button
            type="button"
            className="header-wallet-linkish"
            onClick={props.onCopy}
            aria-label={
              props.copied ? "Wallet address copied" : "Copy wallet address"
            }
            data-testid="header-wallet-copy"
          >
            {props.copied ? "Copied" : "Copy"}
          </button>
        </div>
        <p className="header-wallet-muted" role="status">
          Connected
        </p>
      </div>

      <div className="header-wallet-section">
        <p className="header-wallet-label">Network</p>
        <p data-testid="header-wallet-network">
          {props.networkName}
          {props.wrongNetwork ? ` (need ${props.requiredLabel})` : ""}
        </p>
      </div>

      <div
        className="header-wallet-section header-wallet-balances"
        data-testid="header-wallet-balances"
        data-status={balances.status}
      >
        <p className="header-wallet-label">Balances</p>
        <p data-testid="header-wallet-balance-eth">
          {balanceLine("ETH", balances.ethHuman, balances.status)}
        </p>
        <p data-testid="header-wallet-balance-usdc">
          {balanceLine("USDC", balances.usdcHuman, balances.status)}
        </p>
      </div>

      <div className="header-wallet-menu-actions">
        {props.policiesLink}
        {props.wrongNetwork ? (
          <button
            type="button"
            className="header-wallet-linkish"
            onClick={props.onSwitch}
            disabled={props.pending}
            data-testid="header-wallet-switch-network"
          >
            Switch Network
          </button>
        ) : null}
        {props.scanUrl ? (
          <a
            className="header-wallet-linkish"
            href={props.scanUrl}
            target="_blank"
            rel="noreferrer"
            aria-label="View address on BaseScan (opens in a new tab)"
            data-testid="header-wallet-basescan"
          >
            View on BaseScan
          </a>
        ) : null}
        <button
          type="button"
          className="header-wallet-disconnect"
          onClick={props.onDisconnect}
          aria-label="Disconnect wallet"
          data-testid="header-wallet-disconnect"
        >
          Disconnect
        </button>
      </div>
    </div>
  );
}
