"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { ApplicationHireView } from "../src/hiring/application-hire-types.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import { assessBrowserPaymentSigningAvailability } from "../src/payment/execution-prep/browser-typed-data-signer.ts";
import {
  buildMockJamboPaymentTerms,
} from "../src/ui/browser-wallet-mock.ts";
import {
  BROWSER_WALLET_EIP1193_MODE,
  createBrowserWalletController,
  type BrowserWalletSnapshot,
} from "../src/ui/browser-wallet-eip1193.ts";

/**
 * D12.1 — Real EIP-1193 wallet status surface for Jambo Sepolia.
 * Connect/lifecycle only. Does not request eth_signTypedData_v4.
 * Mock panel remains the offline demo path; this surface is distinguishable.
 */
export function BrowserWalletPaymentPanel(props: {
  readonly hireView: ApplicationHireView;
}) {
  const controllerRef = useRef<ReturnType<
    typeof createBrowserWalletController
  > | null>(null);
  const [wallet, setWallet] = useState<BrowserWalletSnapshot>(() => ({
    available: false,
    state: "unavailable",
    account: null,
    chainId: null,
    networkLabel: null,
    caip2: null,
    jamboNetworkReady: false,
    synthetic: false,
    source: "eip1193",
    mode: BROWSER_WALLET_EIP1193_MODE,
  }));
  const [pending, startTransition] = useTransition();
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const terms = useMemo(
    () => buildMockJamboPaymentTerms(props.hireView),
    [props.hireView],
  );

  useEffect(() => {
    const controller = createBrowserWalletController();
    controllerRef.current = controller;
    let cancelled = false;
    void controller.refresh().then((snap) => {
      if (!cancelled) setWallet(snap);
    });
    return () => {
      cancelled = true;
      controller.dispose();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, []);

  const signing = assessBrowserPaymentSigningAvailability({
    gate: CLOSED_LIVE_EXECUTION_GATE,
    walletConnected: wallet.account != null && wallet.state !== "rejected",
    jamboNetworkReady: wallet.jamboNetworkReady,
  });

  function onConnect() {
    const controller = controllerRef.current;
    if (!controller) return;
    setStatusNote(null);
    startTransition(async () => {
      const next = await controller.connect();
      setWallet(next);
      if (next.state === "rejected") {
        setStatusNote("Wallet connection rejected by user or provider.");
      } else if (next.state === "unavailable") {
        setStatusNote("No EIP-1193 wallet detected in this browser.");
      } else if (next.state === "wrong-network") {
        setStatusNote(
          "Connected, but not on Base Sepolia (84532). Switch network in your wallet — AgentHire will not auto-switch.",
        );
      }
    });
  }

  function onDisconnect() {
    const controller = controllerRef.current;
    if (!controller) return;
    setStatusNote(null);
    setWallet(controller.disconnect());
  }

  return (
    <section
      className="panel mock-browser-payment"
      data-testid="browser-wallet-payment"
      data-wallet-source="eip1193"
      aria-labelledby="browser-wallet-heading"
    >
      <h3 id="browser-wallet-heading">Browser wallet (EIP-1193)</h3>
      <p className="lede" role="note">
        Real wallet connect for Architecture A. Distinct from the mock demo
        panel. Connection does not mean paid-ready. D12.2 server bridge is
        offline/synthetic only — real typed-data payment signing stays
        unavailable while the live gate is closed.
      </p>

      <p className="lede" data-testid="browser-wallet-mode">
        Mode: {BROWSER_WALLET_EIP1193_MODE}
      </p>
      <p className="lede" data-testid="browser-wallet-execution-mode">
        Selected execution mode: architecture-a-offline-synthetic (gate closed —
        no real pay button)
      </p>

      <dl className="hire-review-meta">
        <div>
          <dt>Wallet state</dt>
          <dd data-testid="browser-wallet-state">{wallet.state}</dd>
        </div>
        <div>
          <dt>Account</dt>
          <dd className="mono" data-testid="browser-wallet-account">
            {wallet.account ?? "—"}
          </dd>
        </div>
        <div>
          <dt>Network</dt>
          <dd data-testid="browser-wallet-network">
            {wallet.networkLabel ?? "—"}
            {wallet.caip2 ? ` (${wallet.caip2})` : ""}
          </dd>
        </div>
        <div>
          <dt>Jambo network ready</dt>
          <dd data-testid="browser-wallet-jambo-ready">
            {String(wallet.jamboNetworkReady)}
          </dd>
        </div>
        <div>
          <dt>Paid-ready</dt>
          <dd data-testid="browser-wallet-payment-ready">false</dd>
        </div>
        <div>
          <dt>Live gate</dt>
          <dd data-testid="browser-wallet-live-gate">
            {String(CLOSED_LIVE_EXECUTION_GATE.open)}
          </dd>
        </div>
        <div>
          <dt>Hire</dt>
          <dd className="mono">{props.hireView.applicationHireId}</dd>
        </div>
      </dl>

      <div className="callout" role="note">
        <strong>Payment terms (quote preview — server pin required in D12.2)</strong>
        <ul>
          <li>
            Amount: {terms.amountHuman} ({terms.amountAtomic} atomic {terms.asset})
          </li>
          <li>Network: {terms.network}</li>
          <li>
            Pay to: <span className="mono">{terms.payTo}</span>
          </li>
          <li>
            Fingerprint:{" "}
            <span className="mono">{terms.approvalFingerprint}</span>
          </li>
        </ul>
      </div>

      <div className="task-console-actions">
        <button
          type="button"
          className="btn-primary"
          onClick={onConnect}
          disabled={
            pending ||
            wallet.state === "connected" ||
            wallet.state === "wrong-network" ||
            wallet.state === "unavailable"
          }
          data-testid="browser-wallet-connect"
        >
          {pending && wallet.state === "connecting"
            ? "Connecting…"
            : wallet.state === "unavailable"
              ? "No wallet detected"
              : "Connect browser wallet"}
        </button>
        <button
          type="button"
          className="btn secondary"
          onClick={onDisconnect}
          data-testid="browser-wallet-disconnect"
        >
          Disconnect
        </button>
        <button
          type="button"
          className="btn secondary"
          disabled
          title={signing.reason}
          data-testid="browser-wallet-authorize"
          data-signing-code={signing.code}
        >
          Authorize payment (unavailable — gate closed)
        </button>
      </div>
      <p
        className="lede"
        data-testid="browser-wallet-d122-honesty"
        role="note"
      >
        Offline Architecture A buyer bridge may run with synthetic signatures +
        injected transport in tests. This panel never opens a live pay path and
        never auto-falls back to the operator signer.
      </p>

      <div
        className="callout"
        role="status"
        data-testid="browser-wallet-signing-status"
        data-code={signing.code}
      >
        <strong>Signing status: {signing.code}</strong>
        <p>{signing.reason}</p>
        <ul className="mono">
          <li>canPromptWallet={String(signing.canPromptWallet)}</li>
          <li>paymentReady={String(signing.paymentReady)}</li>
          <li>liveGateOpen={String(signing.liveGateOpen)}</li>
          <li>synthetic={String(wallet.synthetic)}</li>
          <li>source={wallet.source}</li>
        </ul>
      </div>

      {statusNote ? (
        <div
          className="callout danger"
          role="alert"
          data-testid="browser-wallet-status-note"
        >
          {statusNote}
        </div>
      ) : null}
    </section>
  );
}
