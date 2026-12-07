"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import {
  compactNetworkLabel,
  emptyWalletBalances,
  explorerAddressUrl,
  fetchWalletBalances,
  type WalletBalanceSnapshot,
} from "../src/ui/browser-wallet-balances.ts";
import { useWalletSession } from "./WalletSessionProvider.tsx";

function shortenAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

const BALANCE_STALE_MS = 60_000;

/**
 * Single application-header wallet surface (D13.6 → D13.8).
 * Compact account chip + menu: copy, network, ETH/USDC, BaseScan, Disconnect.
 * Explicit connect only — no auto-sign / auto-pay / silent switch / auto-reconnect.
 */
export function HeaderWalletControl() {
  const {
    wallet,
    connect,
    disconnect,
    requestSwitchNetwork,
    requiredChainId,
    getProvider,
  } = useWalletSession();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  const [balances, setBalances] = useState<WalletBalanceSnapshot>(() =>
    emptyWalletBalances(),
  );
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const balanceGenRef = useRef(0);
  const balanceFetchedAtRef = useRef(0);
  const balanceKeyRef = useRef<string | null>(null);
  const balanceStatusRef = useRef<WalletBalanceSnapshot["status"]>("idle");

  useEffect(() => {
    balanceStatusRef.current = balances.status;
  }, [balances.status]);

  useEffect(() => {
    function onDocClick(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  // Refresh balances on connect / account / chain — not on a poll timer.
  // Menu open refreshes only when stale.
  useEffect(() => {
    const account = wallet.account;
    const chainId = wallet.chainId;
    if (!account || chainId == null || wallet.state === "disconnected") {
      balanceGenRef.current += 1;
      balanceKeyRef.current = null;
      setBalances(emptyWalletBalances({ status: "idle" }));
      return;
    }

    const key = `${account}:${chainId}`;
    const gen = ++balanceGenRef.current;
    setBalances(
      emptyWalletBalances({
        status: "loading",
        account,
        chainId,
      }),
    );

    const provider = getProvider();
    if (!provider) {
      if (balanceGenRef.current !== gen) return;
      setBalances(
        emptyWalletBalances({
          status: "unavailable",
          account,
          chainId,
          error: "no_provider",
        }),
      );
      return;
    }

    let cancelled = false;
    void fetchWalletBalances({
      provider,
      account,
      chainId,
      isCurrent: () => balanceGenRef.current === gen && !cancelled,
    }).then((snap) => {
      if (cancelled || balanceGenRef.current !== gen) return;
      balanceKeyRef.current = key;
      balanceFetchedAtRef.current = Date.now();
      setBalances(snap);
    });

    return () => {
      cancelled = true;
    };
  }, [wallet.account, wallet.chainId, wallet.state, getProvider]);

  useEffect(() => {
    if (!open) return;
    const account = wallet.account;
    const chainId = wallet.chainId;
    if (!account || chainId == null) return;
    const key = `${account}:${chainId}`;
    const now = Date.now();
    if (
      balanceKeyRef.current === key &&
      now - balanceFetchedAtRef.current < BALANCE_STALE_MS &&
      (balanceStatusRef.current === "ready" ||
        balanceStatusRef.current === "unsupported-network" ||
        balanceStatusRef.current === "loading")
    ) {
      return;
    }
    const gen = ++balanceGenRef.current;
    setBalances(
      emptyWalletBalances({
        status: "loading",
        account,
        chainId,
      }),
    );
    const provider = getProvider();
    if (!provider) {
      setBalances(
        emptyWalletBalances({
          status: "unavailable",
          account,
          chainId,
          error: "no_provider",
        }),
      );
      return;
    }
    let cancelled = false;
    void fetchWalletBalances({
      provider,
      account,
      chainId,
      isCurrent: () => balanceGenRef.current === gen && !cancelled,
    }).then((snap) => {
      if (cancelled || balanceGenRef.current !== gen) return;
      balanceKeyRef.current = key;
      balanceFetchedAtRef.current = Date.now();
      setBalances(snap);
    });
    return () => {
      cancelled = true;
    };
  }, [open, wallet.account, wallet.chainId, getProvider]);

  async function onConnect() {
    setPending(true);
    try {
      await connect();
      setOpen(true);
    } finally {
      setPending(false);
    }
  }

  async function onCopy() {
    if (!wallet.account) return;
    try {
      await navigator.clipboard.writeText(wallet.account);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  async function onSwitch() {
    setPending(true);
    try {
      await requestSwitchNetwork();
    } finally {
      setPending(false);
    }
  }

  function onDisconnect() {
    balanceGenRef.current += 1;
    balanceKeyRef.current = null;
    setBalances(emptyWalletBalances({ status: "idle" }));
    disconnect();
    setOpen(false);
  }

  if (!wallet.available || wallet.state === "unavailable") {
    return (
      <div className="header-wallet" data-testid="header-wallet" data-state="unavailable">
        <Link
          href="/spending-policies"
          className="header-wallet-linkish header-wallet-spending-standalone"
          data-testid="header-wallet-spending-policies"
        >
          Spending Policies
        </Link>
        <button
          type="button"
          className="btn-primary"
          disabled
          title="No EIP-1193 wallet detected in this browser"
          data-testid="header-wallet-connect"
        >
          Connect Wallet
        </button>
      </div>
    );
  }

  if (
    wallet.state === "disconnected" ||
    wallet.state === "connecting" ||
    wallet.state === "rejected" ||
    !wallet.account
  ) {
    return (
      <div className="header-wallet" data-testid="header-wallet" data-state={wallet.state}>
        <Link
          href="/spending-policies"
          className="header-wallet-linkish header-wallet-spending-standalone"
          data-testid="header-wallet-spending-policies"
        >
          Spending Policies
        </Link>
        <button
          type="button"
          className="btn-primary"
          onClick={() => void onConnect()}
          disabled={pending || wallet.state === "connecting"}
          data-testid="header-wallet-connect"
        >
          {pending || wallet.state === "connecting"
            ? "Connecting…"
            : "Connect Wallet"}
        </button>
      </div>
    );
  }

  const wrongNetwork = wallet.state === "wrong-network";
  const requiredLabel =
    requiredChainId === 8453
      ? "Base Mainnet"
      : requiredChainId === 84532
        ? "Base Sepolia"
        : `chain ${requiredChainId}`;
  const chipNetwork = wrongNetwork
    ? "Wrong network"
    : compactNetworkLabel(wallet.chainId, wallet.networkLabel);
  const scanUrl = explorerAddressUrl(wallet.chainId, wallet.account);
  const short = shortenAddress(wallet.account);

  function balanceLine(
    label: string,
    human: string | null,
    status: WalletBalanceSnapshot["status"],
  ): string {
    if (status === "loading") return `${label} …`;
    if (status === "unavailable") return `${label} unavailable`;
    if (status === "unsupported-network" && label === "USDC") {
      return `${label} —`;
    }
    if (human == null) return `${label} —`;
    return `${label} ${human}`;
  }

  return (
    <div
      className="header-wallet"
      ref={rootRef}
      data-testid="header-wallet"
      data-state={wallet.state}
      data-account={wallet.account}
      data-network={wallet.networkLabel ?? ""}
    >
      <button
        type="button"
        className="wallet-compact"
        data-state={wallet.state}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
        data-testid="header-wallet-account"
      >
        <span>{short}</span>
        <span aria-hidden="true">·</span>
        <span>{chipNetwork}</span>
      </button>
      {open ? (
        <div
          className="header-wallet-menu"
          id={menuId}
          role="menu"
          data-testid="header-wallet-menu"
        >
          <div className="header-wallet-identity">
            <div className="header-wallet-identity-row">
              <span className="header-wallet-short" data-testid="header-wallet-short">
                {short}
              </span>
              <button
                type="button"
                className="header-wallet-linkish"
                onClick={() => void onCopy()}
                data-testid="header-wallet-copy"
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <p className="header-wallet-muted">Connected</p>
          </div>

          <div className="header-wallet-section">
            <p className="header-wallet-label">Network</p>
            <p data-testid="header-wallet-network">
              {wallet.networkLabel ?? "—"}
              {wrongNetwork ? ` (need ${requiredLabel})` : ""}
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
            <Link
              href="/spending-policies"
              className="header-wallet-linkish"
              data-testid="header-wallet-spending-policies"
              onClick={() => setOpen(false)}
              role="menuitem"
            >
              Spending Policies
            </Link>
            {wrongNetwork ? (
              <button
                type="button"
                className="header-wallet-linkish"
                onClick={() => void onSwitch()}
                disabled={pending}
                data-testid="header-wallet-switch-network"
              >
                Switch Network
              </button>
            ) : null}
            {scanUrl ? (
              <a
                className="header-wallet-linkish"
                href={scanUrl}
                target="_blank"
                rel="noreferrer"
                data-testid="header-wallet-basescan"
              >
                View on BaseScan
              </a>
            ) : null}
            <button
              type="button"
              className="header-wallet-disconnect"
              onClick={onDisconnect}
              data-testid="header-wallet-disconnect"
            >
              Disconnect
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
