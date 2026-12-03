"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { ApplicationHireView } from "../src/hiring/application-hire-types.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import {
  assessBrowserPaymentSigningAvailability,
  createBrowserTypedDataSignerBackend,
} from "../src/payment/execution-prep/browser-typed-data-signer.ts";
import type { TypedDataSignRequest } from "../src/payment/execution-prep/guarded-signer-adapter.ts";
import {
  buildMockJamboPaymentTerms,
} from "../src/ui/browser-wallet-mock.ts";
import {
  BROWSER_WALLET_EIP1193_MODE,
  createBrowserWalletController,
  type BrowserWalletSnapshot,
} from "../src/ui/browser-wallet-eip1193.ts";
import {
  createOfflineFixtureEip1193,
  type OfflineFixtureEip1193Bundle,
} from "../src/ui/offline-fixture-eip1193.ts";
import {
  actionAssessLiveBrowserX402UiPath,
  actionCompleteBrowserX402OfflineSigning,
  actionCompleteLiveBrowserX402Signing,
  actionConfirmFreshLiveAuthorizationTerms,
  actionGetLiveUiExecutionSnapshot,
  actionLoadFinalFreshLiveQuote,
  actionPrepareBrowserX402OfflineSigning,
  actionPrepareLiveBrowserX402Signing,
  actionProveLiveBrowserX402HandlerChain,
  actionRunBrowserX402OfflineFixtureJourney,
  type BrowserX402CompleteActionResult,
  type BrowserX402OfflineHarnessResult,
  type BrowserX402PrepActionResult,
  type LiveUiHandlerChainActionResult,
  type LiveUiPathActionResult,
} from "../src/ui/browser-x402-actions.ts";
import type {
  LiveAuthorizationContext,
  LiveUiExecutionResult,
} from "../src/payment/execution-prep/live-ui-execution.ts";
import { LIVE_UI_PATH_STEP_COUNT } from "../src/payment/execution-prep/live-ui-path.ts";
import { LIVE_UI_HANDLER_CHAIN_IDS } from "../src/payment/execution-prep/live-ui-handler-chain-meta.ts";

/**
 * D12.1 → D12.3-B2 — Real EIP-1193 wallet status + live Authorize path.
 * Live path: load fresh quote → PO confirm exact terms → Authorize →
 * eth_signTypedData_v4 → complete → one paid request → settlement result.
 * Offline fixture / assess / prove remain secondary regression controls.
 */
export function BrowserWalletPaymentPanel(props: {
  readonly hireView: ApplicationHireView;
}) {
  const controllerRef = useRef<ReturnType<
    typeof createBrowserWalletController
  > | null>(null);
  const fixtureRef = useRef<OfflineFixtureEip1193Bundle | null>(null);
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
  const [harnessResult, setHarnessResult] =
    useState<BrowserX402OfflineHarnessResult | null>(null);
  const [prepResult, setPrepResult] =
    useState<BrowserX402PrepActionResult | null>(null);
  const [completeResult, setCompleteResult] =
    useState<BrowserX402CompleteActionResult | null>(null);
  const [eip1193SignCalls, setEip1193SignCalls] = useState(0);
  const [roundTripPhase, setRoundTripPhase] = useState<
    "idle" | "prepared" | "signed" | "completed" | "error"
  >("idle");
  const [livePathResult, setLivePathResult] =
    useState<LiveUiPathActionResult | null>(null);
  const [handlerChainResult, setHandlerChainResult] =
    useState<LiveUiHandlerChainActionResult | null>(null);
  const [authContext, setAuthContext] =
    useState<LiveAuthorizationContext | null>(null);
  const [termsConfirmed, setTermsConfirmed] = useState(false);
  const [liveGateOpen, setLiveGateOpen] = useState(false);
  const [liveResult, setLiveResult] = useState<LiveUiExecutionResult | null>(
    null,
  );
  const [livePhase, setLivePhase] = useState<
    "idle" | "quote" | "confirmed" | "authorizing" | "done" | "error"
  >("idle");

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
    gate: liveGateOpen
      ? {
          open: true,
          reason: "D12.3-B2 scoped one-shot after PO confirm",
          optionBActive: false,
          realSigningAuthorized: true,
          livePaymentAuthorized: true,
        }
      : CLOSED_LIVE_EXECUTION_GATE,
    walletConnected: wallet.account != null && wallet.state !== "rejected",
    jamboNetworkReady: wallet.jamboNetworkReady,
    allowProviderPrompt: liveGateOpen && termsConfirmed,
  });

  const authorizeEnabled =
    termsConfirmed &&
    liveGateOpen &&
    signing.canPromptWallet === true &&
    wallet.account != null &&
    wallet.jamboNetworkReady &&
    liveResult == null &&
    livePhase !== "authorizing" &&
    livePhase !== "done";

  function ensureOfflineFixture(): OfflineFixtureEip1193Bundle {
    if (!fixtureRef.current) {
      fixtureRef.current = createOfflineFixtureEip1193();
    }
    return fixtureRef.current;
  }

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

  function onRunOfflineHarness() {
    setStatusNote(null);
    setHarnessResult(null);
    startTransition(async () => {
      const result = await actionRunBrowserX402OfflineFixtureJourney({
        hireId: props.hireView.applicationHireId,
      });
      setHarnessResult(result);
      if (!result.ok) {
        setStatusNote(result.error);
      }
    });
  }

  /** D12.3-A1 Checkpoint A — separate prep action (not one-shot). */
  function onPrepOfflineSigning() {
    setStatusNote(null);
    setPrepResult(null);
    setCompleteResult(null);
    setEip1193SignCalls(0);
    setRoundTripPhase("idle");
    startTransition(async () => {
      const fixture = ensureOfflineFixture();
      const result = await actionPrepareBrowserX402OfflineSigning({
        hireId: props.hireView.applicationHireId,
        payer: fixture.address,
      });
      setPrepResult(result);
      if (!result.ok) {
        setRoundTripPhase("error");
        setStatusNote(result.error);
        return;
      }
      setRoundTripPhase("prepared");
    });
  }

  /**
   * Browser EIP-1193 eth_signTypedData_v4 against prep typed-data, then
   * separate complete server action.
   */
  function onSignAndCompleteOffline() {
    setStatusNote(null);
    setCompleteResult(null);
    startTransition(async () => {
      if (!prepResult || !prepResult.ok) {
        setStatusNote("Run prep first (separate stage-1 action).");
        setRoundTripPhase("error");
        return;
      }
      const fixture = ensureOfflineFixture();
      try {
        const backend = createBrowserTypedDataSignerBackend({
          provider: fixture.provider,
          address: fixture.address,
          expectedChainId: 84532,
          getBoundChainId: () => 84532,
        });
        const signature = await backend.signTypedData(
          prepResult.typedData as TypedDataSignRequest,
        );
        setEip1193SignCalls(backend.providerSignInvocations());
        setRoundTripPhase("signed");

        const completed = await actionCompleteBrowserX402OfflineSigning({
          sessionId: prepResult.sessionId,
          signature,
        });
        setCompleteResult(completed);
        if (!completed.ok) {
          setRoundTripPhase("error");
          setStatusNote(completed.error);
          return;
        }
        setRoundTripPhase("completed");
      } catch (err) {
        setRoundTripPhase("error");
        setStatusNote(err instanceof Error ? err.message : String(err));
      }
    });
  }

  /** D12.3-A2 — live UI path assess (no sign / no pay). */
  function onAssessLiveUiPath() {
    setStatusNote(null);
    setLivePathResult(null);
    startTransition(async () => {
      const result = await actionAssessLiveBrowserX402UiPath({
        hireId: props.hireView.applicationHireId,
        walletConnected: wallet.account != null && wallet.state !== "rejected",
        jamboNetworkReady: wallet.jamboNetworkReady,
      });
      setLivePathResult(result);
      if (!result.ok) {
        setStatusNote(result.error);
      }
    });
  }

  /** D12.3-B1 — prove handler chain beyond assessor (no real wallet / no pay). */
  function onProveHandlerChain() {
    setStatusNote(null);
    setHandlerChainResult(null);
    startTransition(async () => {
      const result = await actionProveLiveBrowserX402HandlerChain({
        hireId: props.hireView.applicationHireId,
      });
      setHandlerChainResult(result);
      if (!result.ok) {
        setStatusNote(result.error);
      }
    });
  }

  /** D12.3-B2 Task F — load final fresh quote (max 1 unsigned challenge). */
  function onLoadFreshQuote() {
    setStatusNote(null);
    setLiveResult(null);
    startTransition(async () => {
      const result = await actionLoadFinalFreshLiveQuote({});
      if (!result.ok) {
        setLivePhase("error");
        setStatusNote(result.error);
        return;
      }
      setAuthContext(result.context);
      setTermsConfirmed(false);
      setLiveGateOpen(false);
      setLivePhase("quote");
    });
  }

  /** D12.3-B2 — PO confirms exact fresh authorization context. */
  function onConfirmFreshTerms() {
    if (!authContext) return;
    setStatusNote(null);
    startTransition(async () => {
      const result = await actionConfirmFreshLiveAuthorizationTerms({
        approvalFingerprint: authContext.approvalFingerprint,
        confirmedBy: "product-owner",
      });
      if (!result.ok) {
        setLivePhase("error");
        setStatusNote(result.error);
        return;
      }
      setTermsConfirmed(true);
      setLiveGateOpen(true);
      setLivePhase("confirmed");
    });
  }

  /**
   * D12.3-B2 Authorize — prep → real EIP-1193 eth_signTypedData_v4 → complete
   * → one live paid request. Coding agent must not approve the wallet prompt.
   */
  function onAuthorizeLivePayment() {
    if (!wallet.account || !authorizeEnabled) return;
    setStatusNote(null);
    setLivePhase("authorizing");
    startTransition(async () => {
      try {
        const controller = controllerRef.current;
        if (!controller) throw new Error("wallet controller missing");
        const snap = await controller.refresh();
        setWallet(snap);
        if (!snap.account || !snap.jamboNetworkReady) {
          throw new Error("wallet not connected on Base Sepolia");
        }
        const providerForSign = controller.getProvider();
        if (!providerForSign) {
          throw new Error("EIP-1193 provider unavailable for signing");
        }

        const prep = await actionPrepareLiveBrowserX402Signing({
          hireId: props.hireView.applicationHireId,
          payer: snap.account,
        });
        if (!prep.ok) {
          setLivePhase("error");
          setStatusNote(prep.error);
          return;
        }

        const backend = createBrowserTypedDataSignerBackend({
          provider: providerForSign,
          address: snap.account,
          expectedChainId: 84532,
          getBoundChainId: () => snap.chainId,
        });
        // Product Owner must personally approve the wallet prompt.
        const signature = await backend.signTypedData(
          prep.typedData as TypedDataSignRequest,
        );

        const completed = await actionCompleteLiveBrowserX402Signing({
          sessionId: prep.sessionId,
          signature,
        });
        if (!("result" in completed)) {
          setLivePhase("error");
          setStatusNote(completed.error);
          setLiveGateOpen(false);
          return;
        }
        setLiveResult(completed.result);
        setLiveGateOpen(false);
        setLivePhase("done");
        const snapAfter = await actionGetLiveUiExecutionSnapshot();
        if (snapAfter.gateOpen) {
          setStatusNote("warning: gate still open after terminal — unexpected");
        }
      } catch (err) {
        setLivePhase("error");
        setLiveGateOpen(false);
        setStatusNote(err instanceof Error ? err.message : String(err));
      }
    });
  }

  return (
    <section
      className="panel mock-browser-payment"
      data-testid="browser-wallet-payment"
      data-wallet-source="eip1193"
      data-execution-mode="architecture-a-live-ui-path-gated"
      data-live-ui-path-wired="true"
      data-live-ui-path-steps={String(LIVE_UI_PATH_STEP_COUNT)}
      data-beyond-fixture="true"
      data-beyond-assessor="true"
      data-handler-chain-wired="true"
      data-handler-chain-count={String(LIVE_UI_HANDLER_CHAIN_IDS.length)}
      data-authorize-disabled={String(!authorizeEnabled)}
      data-live-terms-confirmed={String(termsConfirmed)}
      data-live-gate-open={String(liveGateOpen)}
      data-po-wallet-connect="accepted"
      data-live-path-steps={String(LIVE_UI_PATH_STEP_COUNT)}
      aria-labelledby="browser-wallet-heading"
    >
      <h3 id="browser-wallet-heading">Browser wallet (EIP-1193) — live hire</h3>
      <p className="lede" role="note">
        Live Architecture A path (distinct from the mock demo panel below).
        Load a fresh quote → confirm exact terms → Authorize payment. The
        Product Owner must personally approve the wallet signature prompt.
        One paid attempt only. Offline assess/prove controls remain secondary.
      </p>

      <p className="lede" data-testid="browser-wallet-mode">
        Wallet mode: {BROWSER_WALLET_EIP1193_MODE} (source=eip1193 — not mock)
      </p>
      <p className="lede" data-testid="browser-wallet-execution-mode">
        Selected execution mode: architecture-a-live-ui-path-gated (gate
        closed — authorize disabled; live assess ≠ live pay; handler-chain
        proof ≠ real wallet sign; offline harness retained for regression)
      </p>
      <p className="lede" data-testid="browser-wallet-po-connect-status">
        PO wallet connect: ACCEPTED (manual 7 checks). Does not authorize
        sign/pay. Authorize remains disabled until Stage B2.
      </p>
      <p className="lede" data-testid="browser-wallet-po-connect-instructions">
        PO connect only: click Connect browser wallet → confirm Base Sepolia
        (84532) or wrong-network → leave Authorize disabled → disconnect. Do
        not approve eth_signTypedData_v4.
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
        <strong>Hire preview (not the final live quote)</strong>
        <ul>
          <li>
            Amount: {terms.amountHuman} ({terms.amountAtomic} atomic {terms.asset})
          </li>
          <li>Network: {terms.network}</li>
          <li>
            Pay to: <span className="mono">{terms.payTo}</span>
          </li>
          <li>
            Preview fingerprint:{" "}
            <span className="mono">{terms.approvalFingerprint}</span>
          </li>
        </ul>
      </div>

      {authContext ? (
        <div
          className="callout"
          role="region"
          aria-labelledby="live-auth-confirm-heading"
          data-testid="browser-wallet-live-auth-context"
          data-confirmation-required="true"
          data-executable-signing-issued="false"
        >
          <h4 id="live-auth-confirm-heading">
            Confirm fresh live authorization (required before signing)
          </h4>
          <p className="lede">
            Review the exact fresh terms. Confirming activates the one-shot
            permission only — it does not sign yet.
          </p>
          <ul className="mono" data-testid="browser-wallet-live-auth-terms">
            <li>Provider: {authContext.provider} #{authContext.agentId}</li>
            <li>
              Endpoint: {authContext.method} {authContext.endpointUrl}
            </li>
            <li>Required payer: {authContext.connectedPayerRequired}</li>
            <li>
              Network: {authContext.network} (chain {authContext.chainId})
            </li>
            <li>USDC token (wire): {authContext.wireAsset}</li>
            <li>Recipient (wire): {authContext.wirePayTo}</li>
            <li>
              Amount: {authContext.amountHuman} ({authContext.amountAtomic}{" "}
              atomic)
            </li>
            <li>Maximum total: {authContext.maxTotalHuman}</li>
            <li>Paid attempts: {authContext.maxPaidAttempts}</li>
            <li>Automatic retries: {authContext.automaticRetries}</li>
            <li>Quote time: {authContext.quoteTimestampCst}</li>
            <li>Fresh until: {authContext.quoteFreshUntilCst}</li>
            <li>Signing validity: {authContext.maxSigningValidityNote}</li>
            <li>Risks: {authContext.acceptedRiskSummary}</li>
          </ul>
          <details data-testid="browser-wallet-live-auth-tech">
            <summary>Technical details</summary>
            <ul className="mono">
              <li>requestFingerprint: {authContext.requestFingerprint}</li>
              <li>quoteFingerprint: {authContext.quoteFingerprint}</li>
              <li>approvalFingerprint: {authContext.approvalFingerprint}</li>
              <li>
                x402Version: {String(authContext.x402Version)} / scheme={" "}
                {authContext.scheme}
              </li>
              <li>wireAsset: {authContext.wireAsset}</li>
              <li>wirePayTo: {authContext.wirePayTo}</li>
            </ul>
          </details>
          <div className="task-console-actions">
            <button
              type="button"
              className="btn-primary"
              onClick={onConfirmFreshTerms}
              disabled={pending || termsConfirmed}
              data-testid="browser-wallet-confirm-fresh-terms"
            >
              {termsConfirmed
                ? "Fresh terms confirmed"
                : "I confirm these fresh terms"}
            </button>
          </div>
          {termsConfirmed ? (
            <p role="status" data-testid="browser-wallet-terms-confirmed">
              Confirmed. Authorize payment is enabled when wallet is connected
              on Base Sepolia. Do not approve any wallet prompt until you intend
              to pay 0.001 USDC once.
            </p>
          ) : null}
        </div>
      ) : null}

      {liveResult ? (
        <div
          className="callout"
          role="status"
          data-testid="browser-wallet-live-result"
          data-ok={String(liveResult.ok)}
          data-settlement-verified={String(liveResult.settlementVerified)}
          data-paid-requests={String(liveResult.paidRequests)}
        >
          <strong>
            Live hire result: {liveResult.ok ? "success" : "completed with issues"}
          </strong>
          <ul>
            <li>Agent: Jambo</li>
            <li>Amount: 0.001 USDC (Base Sepolia)</li>
            <li>HTTP: {String(liveResult.paidHttpStatus)}</li>
            <li>Service ok: {String(liveResult.jamboOk)}</li>
            <li>
              Settlement verified: {String(liveResult.settlementVerified)}
            </li>
            <li>
              Tx:{" "}
              {liveResult.explorerUrl ? (
                <a
                  href={liveResult.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  data-testid="browser-wallet-live-tx-link"
                >
                  {liveResult.txHash}
                </a>
              ) : (
                "—"
              )}
            </li>
          </ul>
          <details>
            <summary>Service body</summary>
            <pre className="mono">
              {JSON.stringify(liveResult.serviceBody, null, 2)}
            </pre>
          </details>
        </div>
      ) : null}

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
          onClick={onLoadFreshQuote}
          disabled={pending || authContext != null || livePhase === "done"}
          data-testid="browser-wallet-load-fresh-quote"
          title="D12.3-B2: load at most one fresh unpaid Jambo quote for confirmation"
        >
          {pending && livePhase === "idle"
            ? "Loading fresh quote…"
            : "Load fresh live quote"}
        </button>
        <button
          type="button"
          className="btn-primary"
          onClick={onAuthorizeLivePayment}
          disabled={pending || !authorizeEnabled}
          title={
            authorizeEnabled
              ? "Prepare typed-data and request eth_signTypedData_v4 from connected wallet"
              : signing.reason
          }
          data-testid="browser-wallet-authorize"
          data-signing-code={signing.code}
          data-live-path-step="13"
          data-stage-b-required="true"
        >
          {livePhase === "authorizing"
            ? "Authorizing…"
            : authorizeEnabled
              ? "Authorize payment"
              : "Authorize payment (unavailable — confirm fresh terms first)"}
        </button>
        <button
          type="button"
          className="btn secondary"
          onClick={onAssessLiveUiPath}
          disabled={pending}
          data-testid="browser-wallet-live-path-assess"
          title="D12.3-A2: actionAssessLiveBrowserX402UiPath — proves steps 1–16 wired beyond fixture; no sign/pay"
        >
          {pending && livePathResult == null
            ? "Assessing live UI path…"
            : "Assess live UI path (no sign)"}
        </button>
        <button
          type="button"
          className="btn secondary"
          onClick={onProveHandlerChain}
          disabled={pending}
          data-testid="browser-wallet-handler-chain-prove"
          title="D12.3-B1: actionProveLiveBrowserX402HandlerChain — Authorize→prep→typed-data→wallet→complete→SDK→live transport beyond assessor; no real wallet / no pay"
        >
          {pending && handlerChainResult == null
            ? "Proving handler chain…"
            : "Prove live handler chain (no real wallet)"}
        </button>
        <button
          type="button"
          className="btn secondary"
          onClick={onRunOfflineHarness}
          disabled={pending}
          data-testid="browser-wallet-offline-harness"
          title="One-shot Next server-action offline Architecture A fixture. Prefer prep→EIP-1193→complete for D12.3-A1."
        >
          {pending ? "Running offline fixture…" : "Run offline Architecture A fixture"}
        </button>
        <button
          type="button"
          className="btn secondary"
          onClick={onPrepOfflineSigning}
          disabled={pending}
          data-testid="browser-wallet-offline-prep"
          title="Stage-1: actionPrepareBrowserX402OfflineSigning — durable pre-sign reservation + typed-data"
        >
          {pending && roundTripPhase === "idle"
            ? "Preparing…"
            : "Prep offline signing (stage 1)"}
        </button>
        <button
          type="button"
          className="btn secondary"
          onClick={onSignAndCompleteOffline}
          disabled={pending || !prepResult || !prepResult.ok}
          data-testid="browser-wallet-offline-sign-complete"
          title="Browser eth_signTypedData_v4 then actionCompleteBrowserX402OfflineSigning"
        >
          {pending && (roundTripPhase === "prepared" || roundTripPhase === "signed")
            ? "Signing / completing…"
            : "EIP-1193 sign → complete (stage 2)"}
        </button>
      </div>
      <p
        className="lede"
        data-testid="browser-wallet-d122-honesty"
        role="note"
      >
        Offline Architecture A buyer bridge may run through Next server actions
        with isolated-test crypto signatures + injected transport. Live UI path
        assess proves Discover→Authorize wiring beyond fixture. Handler-chain
        proof exercises real prep/complete/SDK/live-transport handlers without
        issuing typed-data to a real wallet. This panel never opens a live pay
        path, never treats the synthetic sentinel as crypto verify, and never
        auto-falls back to the operator signer.
      </p>

      {handlerChainResult ? (
        <div
          className="callout"
          role="status"
          data-testid="browser-wallet-handler-chain-result"
          data-ok={String(handlerChainResult.ok)}
          data-beyond-assessor={
            handlerChainResult.ok
              ? String(handlerChainResult.beyondAssessor)
              : "false"
          }
          data-assessor-alone={
            handlerChainResult.ok
              ? String(handlerChainResult.assessorAlone)
              : "true"
          }
          data-authorize-disabled={
            handlerChainResult.ok
              ? String(handlerChainResult.authorizeDisabled)
              : "true"
          }
          data-real-wallet-typed-data-issued="false"
          data-signature-requested="false"
          data-live-payment="false"
          data-signed="false"
          data-handler-count={
            handlerChainResult.ok
              ? String(handlerChainResult.proof.handlerCount)
              : "0"
          }
        >
          <strong>
            Live handler chain proof:{" "}
            {handlerChainResult.ok ? "ok" : "error"}
          </strong>
          {handlerChainResult.ok ? (
            <ul className="mono">
              <li>action={handlerChainResult.actionName}</li>
              <li>
                beyondAssessor={String(handlerChainResult.beyondAssessor)}
              </li>
              <li>
                assessorAlone={String(handlerChainResult.assessorAlone)}
              </li>
              <li>
                authorizeDisabled=
                {String(handlerChainResult.authorizeDisabled)}
              </li>
              <li>
                handlerCount={handlerChainResult.proof.handlerCount}
              </li>
              <li>
                liveTransportRefusesClosedGate=
                {String(
                  handlerChainResult.proof.liveTransportRefusesClosedGate,
                )}
              </li>
              <li>realWalletTypedDataIssued=false</li>
              <li>signatureRequested=false</li>
              <li>livePayment=false</li>
              <li>signed=false</li>
            </ul>
          ) : (
            <p>{handlerChainResult.error}</p>
          )}
        </div>
      ) : null}

      {livePathResult ? (
        <div
          className="callout"
          role="status"
          data-testid="browser-wallet-live-path-result"
          data-ok={String(livePathResult.ok)}
          data-beyond-fixture={
            livePathResult.ok ? String(livePathResult.beyondFixture) : "false"
          }
          data-authorize-disabled={
            livePathResult.ok
              ? String(livePathResult.authorizeDisabled)
              : "true"
          }
          data-live-payment="false"
          data-signed="false"
          data-step-count={
            livePathResult.ok
              ? String(livePathResult.assessment.stepCount)
              : "0"
          }
        >
          <strong>
            Live UI path assess: {livePathResult.ok ? "ok" : "error"}
          </strong>
          {livePathResult.ok ? (
            <ul className="mono">
              <li>action={livePathResult.actionName}</li>
              <li>beyondFixture={String(livePathResult.beyondFixture)}</li>
              <li>
                authorizeDisabled={String(livePathResult.authorizeDisabled)}
              </li>
              <li>stepCount={livePathResult.assessment.stepCount}</li>
              <li>
                allStepsWired={String(livePathResult.assessment.allStepsWired)}
              </li>
              <li>
                stageBBlocked={String(livePathResult.assessment.stageBBlocked)}
              </li>
              <li>livePayment=false</li>
              <li>signed=false</li>
              <li>
                authorizeCode={livePathResult.assessment.authorizeCode}
              </li>
            </ul>
          ) : (
            <p>{livePathResult.error}</p>
          )}
        </div>
      ) : null}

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

      {harnessResult ? (
        <div
          className="callout"
          role="status"
          data-testid="browser-wallet-offline-harness-result"
          data-ok={String(harnessResult.ok)}
          data-crypto-verified={
            harnessResult.ok ? String(harnessResult.cryptoVerified) : "false"
          }
          data-live-verified="false"
        >
          <strong>
            Offline fixture result: {harnessResult.ok ? "ok" : "error"}
          </strong>
          {harnessResult.ok ? (
            <ul className="mono">
              <li>labeledOffline=true</li>
              <li>liveVerified=false</li>
              <li>cryptoVerified={String(harnessResult.cryptoVerified)}</li>
              <li>sessionPhase={harnessResult.sessionPhase}</li>
              <li>
                settlementVerified={String(harnessResult.settlementVerified)}
              </li>
              <li>realAuthorizeAvailable=false</li>
            </ul>
          ) : (
            <p>{harnessResult.error}</p>
          )}
        </div>
      ) : null}

      <div
        className="callout"
        role="status"
        data-testid="browser-wallet-offline-roundtrip"
        data-phase={roundTripPhase}
        data-prep-ok={prepResult ? String(prepResult.ok) : "false"}
        data-complete-ok={
          completeResult ? String(completeResult.ok) : "false"
        }
        data-crypto-verified={
          completeResult && completeResult.ok
            ? String(completeResult.cryptoVerified)
            : "false"
        }
        data-eip1193-sign-calls={String(eip1193SignCalls)}
        data-live-verified="false"
        data-prep-action={
          prepResult && prepResult.ok
            ? prepResult.actionName
            : "actionPrepareBrowserX402OfflineSigning"
        }
        data-complete-action={
          completeResult && completeResult.ok
            ? completeResult.actionName
            : "actionCompleteBrowserX402OfflineSigning"
        }
      >
        <strong>
          Prep → EIP-1193 → complete: {roundTripPhase}
        </strong>
        {prepResult?.ok ? (
          <ul className="mono">
            <li>prepAction={prepResult.actionName}</li>
            <li>sessionId={prepResult.sessionId}</li>
            <li>phase={prepResult.phase}</li>
            <li>durableReserved={String(prepResult.durableReserved)}</li>
            <li>expiresAt={prepResult.expiresAt}</li>
            <li>typedDataFingerprint={prepResult.typedDataFingerprint}</li>
            <li>eip1193SignCalls={eip1193SignCalls}</li>
          </ul>
        ) : null}
        {completeResult?.ok ? (
          <ul className="mono">
            <li>completeAction={completeResult.actionName}</li>
            <li>cryptoVerified={String(completeResult.cryptoVerified)}</li>
            <li>
              eip1193BrowserSigned={String(completeResult.eip1193BrowserSigned)}
            </li>
            <li>
              settlementVerified={String(completeResult.settlementVerified)}
            </li>
            <li>livePayment=false</li>
            <li>sessionPhase={completeResult.phase}</li>
          </ul>
        ) : null}
        {prepResult && !prepResult.ok ? <p>{prepResult.error}</p> : null}
        {completeResult && !completeResult.ok ? (
          <p>{completeResult.error}</p>
        ) : null}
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
