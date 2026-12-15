"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  compactNetworkLabel,
  emptyWalletBalances,
  explorerAddressUrl,
  fetchWalletBalances,
  type WalletBalanceSnapshot,
} from "../src/ui/browser-wallet-balances.ts";
import type {
  WalletConnectError,
  WalletLockHint,
} from "../src/ui/browser-wallet-eip1193.ts";
import { isSupportedWalletChain } from "../src/ui/wallet-networks.ts";
import { useWalletSession } from "./WalletSessionProvider.tsx";
import {
  BaseIcon,
  ChevronDownIcon,
  shortenAddress,
  switchOutcomeMessage,
  walletNetworkName,
  WalletMenuCard,
  type WalletSwitchMessage,
} from "./WalletMenuCard.tsx";

const BALANCE_STALE_MS = 60_000;

/** Concise, actionable copy for a failed or unconfirmed connect attempt. */
function connectErrorMessage(
  error: WalletConnectError | null,
  lockHint: WalletLockHint,
): string | null {
  switch (error) {
    case "rejected":
      return "Connection was cancelled in your wallet. Try again when ready.";
    case "request-pending":
      return "A connection request is already open in your wallet. Approve or dismiss it there.";
    case "locked-or-unauthorized":
      return lockHint === "locked"
        ? "Your wallet is locked. Unlock it, then click Connect Wallet."
        : "Your wallet didn't authorize this site. Unlock it and approve the connection, then try again.";
    case "failed":
      return "Couldn't reach your wallet. Check that it's unlocked, then try again.";
    default:
      return null;
  }
}

/**
 * Single application-header wallet surface (D13.6 → D13.8).
 * Account pill + menu: copy, network switch, ETH/USDC, BaseScan, Disconnect.
 * Explicit connect only — no auto-sign / auto-pay / silent switch / auto-reconnect.
 */
export function HeaderWalletControl() {
  const {
    wallet,
    connect,
    disconnect,
    requestSwitchChain,
    getProvider,
  } = useWalletSession();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  const [switchingTo, setSwitchingTo] = useState<number | null>(null);
  const [switchMessage, setSwitchMessage] = useState<WalletSwitchMessage | null>(
    null,
  );
  const [balances, setBalances] = useState<WalletBalanceSnapshot>(() =>
    emptyWalletBalances(),
  );
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLButtonElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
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

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        pillRef.current?.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(
    () => () => {
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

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
    if (!isSupportedWalletChain(chainId)) {
      balanceKeyRef.current = key;
      balanceFetchedAtRef.current = Date.now();
      setBalances(
        emptyWalletBalances({ status: "unsupported-network", account, chainId }),
      );
      return;
    }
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
    if (!isSupportedWalletChain(chainId)) return;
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
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  async function onSelectChain(targetChainId: number) {
    if (switchingTo != null) return;
    const label = targetChainId === 8453 ? "Base Mainnet" : "Base Sepolia";
    setSwitchMessage(null);
    setSwitchingTo(targetChainId);
    try {
      const result = await requestSwitchChain(targetChainId);
      setSwitchMessage(switchOutcomeMessage(result.outcome, label));
    } catch {
      setSwitchMessage(switchOutcomeMessage("error", label));
    } finally {
      setSwitchingTo(null);
    }
  }

  function onDisconnect() {
    setSwitchMessage(null);
    setSwitchingTo(null);
    balanceGenRef.current += 1;
    balanceKeyRef.current = null;
    setBalances(emptyWalletBalances({ status: "idle" }));
    disconnect();
    setOpen(false);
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
    const note = connectErrorMessage(wallet.lastError, wallet.lockHint);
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
            : "Connect Wallet"}
        </button>
        {note && wallet.state !== "connecting" ? (
          <p
            className="header-wallet-connect-note"
            role="status"
            data-testid="header-wallet-connect-note"
          >
            {note}
          </p>
        ) : null}
      </div>
    );
  }

  const unsupportedNetwork = wallet.chainSupported === false;
  const networkName = unsupportedNetwork
    ? (wallet.chainName ?? "Unsupported network")
    : walletNetworkName(wallet.chainId, wallet.networkLabel, compactNetworkLabel);
  const chipNetwork = networkName;
  const pillState = unsupportedNetwork ? "unsupported-network" : "connected";
  const scanUrl = explorerAddressUrl(wallet.chainId, wallet.account);
  const short = shortenAddress(wallet.account);

  return (
    <div
      className="header-wallet"
      ref={rootRef}
      data-testid="header-wallet"
      data-state={pillState}
      data-account={wallet.account}
      data-network={wallet.networkLabel ?? ""}
    >
      <button
        type="button"
        className="wallet-compact"
        data-state={pillState}
        ref={pillRef}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Wallet ${short}, ${chipNetwork}. ${open ? "Close" : "Open"} wallet menu`}
        onClick={() => setOpen((v) => !v)}
        data-testid="header-wallet-account"
      >
        <BaseIcon size={20} />
        <span className="wallet-compact-address">{short}</span>
        <span className="wallet-dot" aria-hidden="true" />
        <span
          className="wallet-compact-chip"
          title={wallet.chainId === 84532 ? "Test network" : undefined}
        >
          {chipNetwork}
        </span>
        <ChevronDownIcon size={14} className="wallet-compact-chevron" />
      </button>
      {open ? (
        <WalletMenuCard
          id={menuId}
          short={short}
          chainId={wallet.chainId}
          networkName={networkName}
          unsupportedNetwork={unsupportedNetwork}
          balances={balances}
          scanUrl={scanUrl}
          copied={copied}
          pending={pending}
          switchingTo={switchingTo}
          switchMessage={switchMessage}
          onCopy={() => void onCopy()}
          onSelectChain={(id) => void onSelectChain(id)}
          onDisconnect={onDisconnect}
        />
      ) : null}
    </div>
  );
}
