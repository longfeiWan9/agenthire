"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import type { ApplicationHireView } from "../src/hiring/application-hire-types.ts";
import {
  buildMockJamboPaymentTerms,
  createMockWalletController,
  runMockBrowserJamboExecution,
  type MockBrowserExecutionResult,
  type MockWalletSnapshot,
} from "../src/ui/browser-wallet-mock.ts";

/**
 * Mock-only browser wallet + x402 execution panel for Jambo Sepolia demos.
 * Never connects a real wallet or opens the live execution gate.
 */
export function MockBrowserPaymentPanel(props: {
  readonly hireView: ApplicationHireView;
}) {
  const walletRef = useRef(createMockWalletController());
  const consumedRef = useRef(new Set<string>());
  const [wallet, setWallet] = useState<MockWalletSnapshot>(() =>
    walletRef.current.snapshot(),
  );
  const [approved, setApproved] = useState(false);
  const [pending, startTransition] = useTransition();
  const [execution, setExecution] = useState<MockBrowserExecutionResult | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const terms = useMemo(
    () => buildMockJamboPaymentTerms(props.hireView),
    [props.hireView],
  );

  function refreshWallet() {
    setWallet(walletRef.current.snapshot());
  }

  function onConnect() {
    setError(null);
    startTransition(async () => {
      const next = await walletRef.current.connect();
      setWallet(next);
    });
  }

  function onDisconnect() {
    setApproved(false);
    setExecution(null);
    setWallet(walletRef.current.disconnect());
  }

  function onRejectConnect() {
    setWallet(walletRef.current.rejectConnect());
  }

  function onExecute(options?: { readonly allowSignature?: boolean }) {
    setError(null);
    startTransition(async () => {
      const result = await runMockBrowserJamboExecution({
        view: props.hireView,
        wallet: walletRef.current,
        userApprovedPayment: approved,
        allowSignature: options?.allowSignature,
        consumedFingerprints: consumedRef.current,
      });
      setExecution(result);
      setWallet(walletRef.current.snapshot());
      if (
        result.phase === "settlement-verified" &&
        result.approvalFingerprint
      ) {
        consumedRef.current.add(result.approvalFingerprint);
      }
      if (result.blockers.length > 0 && result.phase !== "settlement-verified") {
        setError(result.blockers.join(", "));
      }
    });
  }

  return (
    <section
      className="panel mock-browser-payment"
      data-testid="mock-browser-payment"
      data-wallet-source="mock"
      aria-labelledby="mock-wallet-heading"
    >
      <h3 id="mock-wallet-heading">Mock browser wallet (Jambo Sepolia)</h3>
      <p className="lede" role="note">
        Simulated wallet connection, typed-data authorization, and x402
        execution for demo only. No real wallet is contacted. Distinct from
        the EIP-1193 browser wallet panel. The live execution gate stays closed.
      </p>

      <dl className="hire-review-meta">
        <div>
          <dt>Wallet state</dt>
          <dd data-testid="mock-wallet-state">{wallet.state}</dd>
        </div>
        <div>
          <dt>Account</dt>
          <dd className="mono" data-testid="mock-wallet-account">
            {wallet.account ?? "—"}
          </dd>
        </div>
        <div>
          <dt>Network</dt>
          <dd data-testid="mock-wallet-network">
            {wallet.networkLabel ?? "—"}
          </dd>
        </div>
        <div>
          <dt>Hire</dt>
          <dd className="mono">{props.hireView.applicationHireId}</dd>
        </div>
      </dl>

      <div className="callout" role="note">
        <strong>Payment terms (mock quote)</strong>
        <ul>
          <li>
            Amount: {terms.amountHuman} ({terms.amountAtomic} atomic {terms.asset})
          </li>
          <li>Network: {terms.network}</li>
          <li>
            Pay to: <span className="mono">{terms.payTo}</span>
          </li>
          <li>
            Quote: <span className="mono">{terms.quoteId}</span>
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
          disabled={pending || wallet.state === "connected"}
          data-testid="mock-wallet-connect"
        >
          Connect Wallet
        </button>
        <button
          type="button"
          className="btn secondary"
          onClick={onDisconnect}
          data-testid="mock-wallet-disconnect"
        >
          Disconnect
        </button>
        <button
          type="button"
          className="btn secondary"
          onClick={onRejectConnect}
          data-testid="mock-wallet-reject-connect"
        >
          Simulate rejection
        </button>
        <button
          type="button"
          className="btn secondary"
          onClick={() => {
            setWallet(walletRef.current.setChainId(8453));
          }}
          data-testid="mock-wallet-wrong-network"
        >
          Simulate Mainnet mismatch
        </button>
        <button
          type="button"
          className="btn secondary"
          onClick={() => {
            setWallet(walletRef.current.setChainId(84532));
            refreshWallet();
          }}
        >
          Reset to Sepolia
        </button>
      </div>

      <label className="field" style={{ marginTop: "0.85rem" }}>
        <input
          type="checkbox"
          checked={approved}
          onChange={(e) => setApproved(e.target.checked)}
          data-testid="mock-payment-approve"
        />{" "}
        I explicitly approve this mock payment for the terms above
      </label>

      <div className="task-console-actions">
        <button
          type="button"
          className="btn-primary"
          disabled={pending}
          onClick={() => onExecute()}
          data-testid="mock-payment-execute"
        >
          {pending ? "Simulating…" : "Run mock authorization & execution"}
        </button>
        <button
          type="button"
          className="btn secondary"
          disabled={pending}
          onClick={() => onExecute({ allowSignature: false })}
          data-testid="mock-payment-reject-signature"
        >
          Simulate signature rejection
        </button>
      </div>

      {error ? (
        <div className="callout danger" role="alert" data-testid="mock-payment-error">
          {error}
        </div>
      ) : null}

      {execution ? (
        <div
          className="callout"
          role="status"
          data-testid="mock-payment-result"
          data-phase={execution.phase}
        >
          <strong>Mock execution phase: {execution.phase}</strong>
          <p>{execution.serviceResponseSummary ?? "No service response."}</p>
          <ul className="mono">
            <li>labeledMock={String(execution.labeledMock)}</li>
            <li>liveGateOpen={String(execution.liveGateOpen)}</li>
            <li>realSigningPerformed={String(execution.realSigningPerformed)}</li>
            <li>livePaymentSubmitted={String(execution.livePaymentSubmitted)}</li>
            {execution.mockSettlementTxHash ? (
              <li>mockSettlementTxHash={execution.mockSettlementTxHash}</li>
            ) : null}
          </ul>
          <p role="note">
            This simulated result is not the historical verified Jambo
            settlement and does not authorize a real payment.
          </p>
        </div>
      ) : null}
    </section>
  );
}
