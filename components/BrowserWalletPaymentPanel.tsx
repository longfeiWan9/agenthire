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
  actionPrepareBrowserX402OfflineSigning,
  actionProveLiveBrowserX402HandlerChain,
  actionRunBrowserX402OfflineFixtureJourney,
  type BrowserX402CompleteActionResult,
  type BrowserX402OfflineHarnessResult,
  type BrowserX402PrepActionResult,
  type LiveUiHandlerChainActionResult,
  type LiveUiPathActionResult,
} from "../src/ui/browser-x402-actions.ts";
import { LIVE_UI_PATH_STEP_COUNT } from "../src/payment/execution-prep/live-ui-path.ts";
import { LIVE_UI_HANDLER_CHAIN_IDS } from "../src/payment/execution-prep/live-ui-handler-chain-meta.ts";

/**
 * D12.1 / D12.2-B / D12.3-A1 / D12.3-A2 / D12.3-B1 — Real EIP-1193 wallet
 * status surface for Jambo Sepolia.
 * Connect/lifecycle only for real authorize (disabled while gate closed).
 * Offline Architecture A fixture harness:
 *  - one-shot journey (legacy)
 *  - separate prep → browser EIP-1193 eth_signTypedData_v4 → complete
 * Live UI path assess (D12.3-A2): proves Discover→…→Authorize boundary wiring
 * beyond fixture; never signs / never pays.
 * Live handler-chain proof (D12.3-B1): Authorize→prep→typed-data→wallet→
 * complete→SDK→live transport beyond assessor; never issues typed-data to a
 * real wallet; Authorize stays disabled until B2.
 * Mock panel remains the offline demo path; this surface is distinguishable.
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
      data-authorize-disabled="true"
      data-po-wallet-connect="accepted"
      aria-labelledby="browser-wallet-heading"
    >
      <h3 id="browser-wallet-heading">Browser wallet (EIP-1193)</h3>
      <p className="lede" role="note">
        Real wallet connect for Architecture A. Distinct from the mock demo
        panel. Connection does not mean paid-ready. Offline fixture supports
        prep → EIP-1193 → complete. Live UI path (steps 1–
        {LIVE_UI_PATH_STEP_COUNT}) is wired beyond fixture; handler chain
        (Authorize→prep→typed-data→wallet→complete→SDK→live transport) is
        proven beyond assessor. Authorize stays disabled until Stage B2 PO
        authorization. Do not sign payment prompts.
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
        <strong>Payment terms (quote preview — server pin required)</strong>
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
          data-live-path-step="13"
          data-stage-b-required="true"
        >
          Authorize payment (unavailable — gate closed)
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
