import type { ReactNode } from "react";
import type { WalletBalanceSnapshot } from "../src/ui/browser-wallet-balances.ts";
import type { WalletSwitchChainOutcome } from "../src/ui/browser-wallet-eip1193.ts";
import {
  BaseIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  EthIcon,
  LogoutIcon,
  UsdcIcon,
  WalletIcon,
} from "./WalletIcons.tsx";

export { ChevronDownIcon, ChevronRightIcon, BaseIcon };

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
  return `${label} ${balanceAmount(label, human, status)}`;
}

/** Right-aligned amount shown next to the token name. */
export function balanceAmount(
  label: "ETH" | "USDC",
  human: string | null,
  status: WalletBalanceSnapshot["status"],
): string {
  if (status === "loading") return "…";
  if (status === "unavailable") return "unavailable";
  if (status === "unsupported-network" && label === "USDC") return "—";
  if (human == null) return "—";
  return human;
}

export const SWITCHABLE_CHAINS = [
  { chainId: 8453, label: "Base Mainnet" },
  { chainId: 84532, label: "Base Sepolia" },
] as const;

export type WalletSwitchMessage = {
  readonly tone: "info" | "error";
  readonly text: string;
};

/** Short inline copy for each wallet_switchEthereumChain outcome. */
export function switchOutcomeMessage(
  outcome: WalletSwitchChainOutcome,
  targetLabel: string,
): WalletSwitchMessage | null {
  switch (outcome) {
    case "switched":
      return null;
    case "rejected":
      return { tone: "error", text: "Network switch was cancelled in your wallet." };
    case "pending":
      return {
        tone: "info",
        text: "A network request is already open in your wallet. Approve or dismiss it there.",
      };
    case "unsupported":
      return {
        tone: "error",
        text: `Your wallet doesn't have ${targetLabel} set up. Add it in your wallet, then try again.`,
      };
    case "unavailable":
      return { tone: "error", text: "No wallet connection is available to switch networks." };
    default:
      return { tone: "error", text: `Couldn't switch to ${targetLabel}. Try again from your wallet.` };
  }
}

export type WalletMenuCardProps = {
  readonly id: string;
  readonly short: string;
  readonly chainId: number | null;
  readonly networkName: string;
  readonly wrongNetwork: boolean;
  readonly requiredLabel: string;
  readonly balances: WalletBalanceSnapshot;
  readonly scanUrl: string | null;
  readonly copied: boolean;
  readonly pending: boolean;
  /** Chain a switch is currently in flight for (disables the buttons). */
  readonly switchingTo: number | null;
  readonly switchMessage: WalletSwitchMessage | null;
  readonly onCopy: () => void;
  readonly onSelectChain: (chainId: number) => void;
  readonly onSwitch: () => void;
  readonly onDisconnect: () => void;
  /** Payment Policies link (parent supplies next/link so this stays framework-free). */
  readonly policiesLink: ReactNode;
};

/** Presentational dropdown card; all state and wallet calls stay in the parent. */
export function WalletMenuCard(props: WalletMenuCardProps) {
  const { balances } = props;
  const busy = props.pending || props.switchingTo != null;
  return (
    <div
      className="header-wallet-menu wallet-card"
      id={props.id}
      role="dialog"
      aria-label="Wallet account"
      data-testid="header-wallet-menu"
    >
      <div className="wallet-card-banner">
        <span className="wallet-card-avatar">
          <WalletIcon size={22} />
        </span>
        <div className="wallet-card-identity">
          <div className="wallet-card-address-row">
            <span className="header-wallet-short" data-testid="header-wallet-short">
              {props.short}
            </span>
            <button
              type="button"
              className="wallet-card-copy"
              onClick={props.onCopy}
              aria-label={
                props.copied ? "Wallet address copied" : "Copy wallet address"
              }
              data-testid="header-wallet-copy"
            >
              {props.copied ? <CheckIcon size={14} /> : <CopyIcon size={15} />}
            </button>
            {props.copied ? (
              <span className="wallet-card-copied" role="status">
                Copied
              </span>
            ) : null}
          </div>
          <p className="wallet-card-status" role="status">
            <span className="wallet-dot" aria-hidden="true" />
            Connected
          </p>
        </div>
      </div>

      <section className="wallet-card-section" aria-labelledby={`${props.id}-net`}>
        <p className="header-wallet-label" id={`${props.id}-net`}>
          Network
        </p>
        <div
          className="wallet-network-grid"
          role="group"
          aria-labelledby={`${props.id}-net`}
          data-testid="header-wallet-network"
          data-active-chain={props.chainId ?? ""}
        >
          {SWITCHABLE_CHAINS.map((chain) => {
            const active = props.chainId === chain.chainId;
            return (
              <button
                key={chain.chainId}
                type="button"
                className="wallet-network-btn"
                aria-pressed={active}
                aria-label={
                  active
                    ? `${chain.label}, current network`
                    : `Switch to ${chain.label}`
                }
                disabled={busy && !active}
                onClick={() => {
                  if (!active) props.onSelectChain(chain.chainId);
                }}
                data-active={active ? "true" : "false"}
                data-testid={`header-wallet-network-${chain.chainId}`}
              >
                <BaseIcon size={18} />
                <span>{chain.label}</span>
                {active ? (
                  <span className="wallet-network-check" aria-hidden="true">
                    <CheckIcon size={11} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        {props.switchingTo != null ? (
          <p
            className="wallet-card-note"
            role="status"
            data-testid="header-wallet-switch-message"
            data-tone="info"
          >
            Check your wallet to approve the network switch…
          </p>
        ) : props.switchMessage ? (
          <p
            className="wallet-card-note"
            role="status"
            data-testid="header-wallet-switch-message"
            data-tone={props.switchMessage.tone}
          >
            {props.switchMessage.text}
          </p>
        ) : null}
        {props.wrongNetwork ? (
          <p className="wallet-card-note" data-tone="error" data-testid="header-wallet-wrong-network">
            {props.chainId === 8453 || props.chainId === 84532
              ? `This page needs ${props.requiredLabel}.`
              : `This network isn't supported. This page needs ${props.requiredLabel}.`}{" "}
            <button
              type="button"
              className="header-wallet-linkish"
              onClick={props.onSwitch}
              disabled={busy}
              data-testid="header-wallet-switch-network"
            >
              Switch Network
            </button>
          </p>
        ) : null}
      </section>

      <section
        className="wallet-card-section header-wallet-balances"
        data-testid="header-wallet-balances"
        data-status={balances.status}
      >
        <p className="header-wallet-label">Balances</p>
        <div className="wallet-balance-card">
          <div className="wallet-balance-row" data-testid="header-wallet-balance-eth">
            <span className="wallet-balance-token">
              <EthIcon size={20} />
              ETH
            </span>
            <span className="wallet-balance-amount">
              {balanceAmount("ETH", balances.ethHuman, balances.status)}
            </span>
          </div>
          <div className="wallet-balance-row" data-testid="header-wallet-balance-usdc">
            <span className="wallet-balance-token">
              <UsdcIcon size={20} />
              USDC
            </span>
            <span className="wallet-balance-amount">
              {balanceAmount("USDC", balances.usdcHuman, balances.status)}
            </span>
          </div>
        </div>
      </section>

      <div className="wallet-card-links">
        {props.scanUrl ? (
          <a
            className="wallet-card-row"
            href={props.scanUrl}
            target="_blank"
            rel="noreferrer"
            aria-label="View address on BaseScan (opens in a new tab)"
            data-testid="header-wallet-basescan"
          >
            <span>View on BaseScan</span>
            <ChevronRightIcon size={16} />
          </a>
        ) : null}
        {props.policiesLink}
      </div>

      <button
        type="button"
        className="wallet-card-disconnect"
        onClick={props.onDisconnect}
        aria-label="Disconnect wallet"
        data-testid="header-wallet-disconnect"
      >
        <LogoutIcon size={16} />
        <span>Disconnect</span>
      </button>
    </div>
  );
}
