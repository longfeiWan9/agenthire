"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useWalletSession } from "./WalletSessionProvider.tsx";

function shortenAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * Single application-header wallet surface (D13.6).
 * Explicit connect only — no auto-sign / auto-pay / silent switch.
 */
export function HeaderWalletControl() {
  const {
    wallet,
    connect,
    disconnect,
    requestSwitchNetwork,
    requiredChainId,
  } = useWalletSession();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function onDocClick(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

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

  if (!wallet.available || wallet.state === "unavailable") {
    return (
      <div className="header-wallet" data-testid="header-wallet" data-state="unavailable">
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
        <button
          type="button"
          className="btn-primary"
          onClick={() => void onConnect()}
          disabled={pending || wallet.state === "connecting"}
          data-testid="header-wallet-connect"
        >
          {pending || wallet.state === "connecting"
            ? "Connecting…"
            : wallet.state === "rejected"
              ? "Connect Wallet"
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
        <span>{shortenAddress(wallet.account)}</span>
        <span aria-hidden="true">·</span>
        <span>{wrongNetwork ? "Wrong network" : (wallet.networkLabel ?? "Unknown")}</span>
      </button>
      {open ? (
        <div
          className="header-wallet-menu"
          id={menuId}
          role="menu"
          data-testid="header-wallet-menu"
        >
          <p>Connected account</p>
          <div className="header-wallet-account">{wallet.account}</div>
          <p>
            Network: {wallet.networkLabel ?? "—"}
            {wrongNetwork ? ` (need ${requiredLabel})` : ""}
          </p>
          <div className="payment-review-actions">
            <button
              type="button"
              className="btn secondary"
              onClick={() => void onCopy()}
              data-testid="header-wallet-copy"
            >
              {copied ? "Copied" : "Copy address"}
            </button>
            {wrongNetwork ? (
              <button
                type="button"
                className="btn-primary"
                onClick={() => void onSwitch()}
                disabled={pending}
                data-testid="header-wallet-switch-network"
              >
                Switch Network
              </button>
            ) : null}
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                disconnect();
                setOpen(false);
              }}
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
