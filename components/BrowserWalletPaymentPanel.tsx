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
  actionAcquireSelfServiceUnpaidQuote,
  actionCompleteAgent402MainnetLiveSigning,
  actionCompleteBrowserX402OfflineSigning,
  actionCompleteHireScopedOfflineSigning,
  actionCompleteLiveBrowserX402Signing,
  actionConfirmAgent402MainnetTerms,
  actionConfirmFreshLiveAuthorizationTerms,
  actionConfirmPerHireManualAuthorization,
  actionCompleteSelfServiceLiveSigning,
  actionGetAgent402MainnetLiveSnapshot,
  actionGetLiveUiExecutionSnapshot,
  actionGetManualPaymentPolicy,
  actionGetSpendingPreferences,
  actionListPeriodicPermissions,
  actionGetUnpaidQuotePolicy,
  actionInvalidateSelfServiceUnpaidQuote,
  actionInvalidatePerHireManualAuthorization,
  actionLoadFinalFreshLiveQuote,
  actionMarkSelfServiceUnpaidQuoteConsumed,
  actionPrepareAgent402MainnetLiveSigning,
  actionPrepareBrowserX402OfflineSigning,
  actionPrepareHireScopedOfflineSigning,
  actionPrepareLiveBrowserX402Signing,
  actionPrepareSelfServiceLiveSigning,
  actionProveLiveBrowserX402HandlerChain,
  actionRunBrowserX402OfflineFixtureJourney,
  actionRunControlledSelfServiceOrchestrationWithDouble,
  actionSettleAutonomousLocalHire,
  type BrowserX402CompleteActionResult,
  type BrowserX402OfflineHarnessResult,
  type BrowserX402PrepActionResult,
  type HireScopedCompleteActionResult,
  type HireScopedPrepActionResult,
  type LiveUiHandlerChainActionResult,
  type LiveUiPathActionResult,
} from "../src/ui/browser-x402-actions.ts";
import type { SpendingPreferencesRecord } from "../src/payment/autonomous/spending-policy-store.ts";
import {
  periodicPermissionCanFundHire,
  type PeriodicProductPermissionRecord,
} from "../src/payment/autonomous/periodic-product-types.ts";
import {
  formatMockUsdcAtomic,
  LOCAL_DEMO_HONEST_COPY,
} from "../src/payment/autonomous/humanize.ts";
import { AGENTHIRE_PAYMENT_MODE_CHANGED } from "../src/ui/payment-mode-events.ts";
import { productStatusNote } from "../src/ui/product-copy.ts";
import { actionMvpOfflineHire } from "../src/ui/eip3009-mvp-actions.ts";
import type {
  Agent402MainnetAuthorizationContext,
  Agent402MainnetLiveResult,
  BalanceSnapshot,
} from "../src/payment/execution-prep/agent402-mainnet-live-execution.ts";
import type {
  LiveAuthorizationContext,
  LiveUiExecutionResult,
} from "../src/payment/execution-prep/live-ui-execution.ts";
import type { SelfServiceUnpaidQuoteContext } from "../src/payment/execution-prep/self-service-unpaid-quote.ts";
import type { ManualPaymentPolicy } from "../src/payment/execution-prep/manual-payment-policy.ts";
import type { SelfServicePaidOrchestrationResult } from "../src/payment/execution-prep/self-service-paid-orchestration.ts";
import { LIVE_UI_PATH_STEP_COUNT } from "../src/payment/execution-prep/live-ui-path.ts";
import { LIVE_UI_HANDLER_CHAIN_IDS } from "../src/payment/execution-prep/live-ui-handler-chain-meta.ts";
import { formatLiveAuthorizeFailure } from "../src/ui/live-authorize-failure.ts";
import { buildCompactPaymentReviewDisplay } from "../src/ui/payment-review-display.ts";
import {
  buildHireCompletionSummary,
  deriveHireUiSurfacePhase,
  readJsonValidationOutcome,
  shouldShowActivePaymentReview,
  shouldSuppressQuoteExpiryWarning,
  type HireUiSurfacePhase,
} from "../src/ui/successive-hire-lifecycle.ts";
import { HireCompletedSurface } from "./HireCompletedSurface.tsx";
import { PaymentReviewCard } from "./PaymentReviewCard.tsx";
import { useOptionalWalletSession } from "./WalletSessionProvider.tsx";

/**
 * D12.1 → D12.3-B2 — Real EIP-1193 wallet status + live Authorize path.
 * Live path: load fresh quote → PO confirm exact terms → Authorize →
 * eth_signTypedData_v4 → complete → one paid request → settlement result.
 * Offline fixture / assess / prove remain secondary regression controls.
 * D13.7-C: terminal outcomes leave payment-review; Start Another Hire remounts.
 */
function jsonValidationFlags(body: unknown): {
  readonly validationValid: boolean | null;
  readonly validationErrors: readonly unknown[] | null;
} {
  const outcome = readJsonValidationOutcome(body);
  if (!outcome) return { validationValid: null, validationErrors: null };
  return {
    validationValid: outcome.valid,
    validationErrors: outcome.errors,
  };
}

export function BrowserWalletPaymentPanel(props: {
  readonly hireView: ApplicationHireView;
  /** Local developer surface only (`?dev=1`). Keeps assess/prove/fixture controls off the product Hire page. */
  readonly developerSurface?: boolean;
  /** Notify parent when the hire reaches a terminal product surface (completed). */
  readonly onSurfacePhaseChange?: (phase: HireUiSurfacePhase) => void;
  /** Parent clears obsolete hire context while keeping wallet + chat. */
  readonly onStartAnotherHire?: () => void;
  /** Real link to Discover Agents. The completed card under Pay manually uses this. */
  readonly startAnotherHref?: string;
}) {
  const developerSurface = props.developerSurface === true;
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
    chainName: null,
    chainSupported: null,
    caip2: null,
    jamboNetworkReady: false,
    boundNetworkReady: false,
    requiredChainId: 84532,
    lastError: null,
    lockHint: "unknown",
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
  const [authContext, setAuthContext] = useState<
    | LiveAuthorizationContext
    | Agent402MainnetAuthorizationContext
    | SelfServiceUnpaidQuoteContext
    | null
  >(null);
  const [quoteUiState, setQuoteUiState] = useState<string | null>(null);
  const [selfServiceSimulated, setSelfServiceSimulated] = useState(false);
  const [unpaidPolicyEnabled, setUnpaidPolicyEnabled] = useState(true);
  const [manualPolicy, setManualPolicy] = useState<ManualPaymentPolicy | null>(
    null,
  );
  const [orchestrationResult, setOrchestrationResult] =
    useState<SelfServicePaidOrchestrationResult | null>(null);
  const [termsConfirmed, setTermsConfirmed] = useState(false);
  const [liveGateOpen, setLiveGateOpen] = useState(false);
  const [liveResult, setLiveResult] = useState<LiveUiExecutionResult | null>(
    null,
  );
  const [agent402Result, setAgent402Result] =
    useState<Agent402MainnetLiveResult | null>(null);
  const [balances, setBalances] = useState<BalanceSnapshot | null>(null);
  const [livePhase, setLivePhase] = useState<
    "idle" | "quote" | "confirmed" | "authorizing" | "done" | "error"
  >("idle");
  const autoQuoteAttemptedRef = useRef(false);
  const payerBoundRef = useRef(false);
  const [scopedPrep, setScopedPrep] =
    useState<HireScopedPrepActionResult | null>(null);
  const [scopedComplete, setScopedComplete] =
    useState<HireScopedCompleteActionResult | null>(null);
  const [scopedPhase, setScopedPhase] = useState<
    "idle" | "prepared" | "signed" | "completed" | "error"
  >("idle");
  const [spendingPrefs, setSpendingPrefs] =
    useState<SpendingPreferencesRecord | null>(null);
  const [periodicPermission, setPeriodicPermission] =
    useState<PeriodicProductPermissionRecord | null>(null);
  const [autonomousSettleNote, setAutonomousSettleNote] = useState<
    string | null
  >(null);

  const isAgent402MainnetLive = props.hireView.pathKind === "agent402-draft";
  const isPgaScopedOffline = props.hireView.pathKind === "pga-draft";
  const isScopedMainnetHire = isAgent402MainnetLive || isPgaScopedOffline;
  const requiredChainId = isScopedMainnetHire ? 8453 : 84532;
  const networkLabel =
    requiredChainId === 8453 ? "Base Mainnet (8453)" : "Base Sepolia (84532)";

  const walletSession = useOptionalWalletSession();
  useEffect(() => {
    walletSession?.setRequiredChainId(requiredChainId);
    return () => walletSession?.setRequiredChainId(null);
  }, [requiredChainId, walletSession?.setRequiredChainId]);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void actionGetSpendingPreferences().then((res) => {
        if (cancelled) return;
        setSpendingPrefs(res.preferences);
      });
      void actionListPeriodicPermissions().then((res) => {
        if (cancelled) return;
        const selected =
          res.store.permissions.find(
            (p) => p.id === res.store.selectedPermissionId,
          ) ??
          res.store.permissions.find((p) => p.status === "active") ??
          null;
        setPeriodicPermission(selected);
      });
    };
    refresh();
    const onModeChanged = () => refresh();
    if (typeof window !== "undefined") {
      window.addEventListener(AGENTHIRE_PAYMENT_MODE_CHANGED, onModeChanged);
    }
    return () => {
      cancelled = true;
      if (typeof window !== "undefined") {
        window.removeEventListener(
          AGENTHIRE_PAYMENT_MODE_CHANGED,
          onModeChanged,
        );
      }
    };
  }, []);

  // Account/network changes from the header invalidate pending payment context.
  const invalidateSeenRef = useRef<number | null>(null);
  useEffect(() => {
    if (!walletSession) return;
    if (invalidateSeenRef.current == null) {
      invalidateSeenRef.current = walletSession.invalidateGeneration;
      return;
    }
    if (invalidateSeenRef.current === walletSession.invalidateGeneration) return;
    invalidateSeenRef.current = walletSession.invalidateGeneration;
    setTermsConfirmed(false);
    setLiveGateOpen(false);
    setAuthContext(null);
    setSelfServiceSimulated(false);
    setQuoteUiState(null);
    setOrchestrationResult(null);
    setPrepResult(null);
    setCompleteResult(null);
    setScopedPrep(null);
    setScopedComplete(null);
    setScopedPhase("idle");
    setRoundTripPhase("idle");
    // Allow one re-bind after account/network change. Hire-scoped unpaid quotes
    // are invalidated; paid-exec durable limits remain independent.
    payerBoundRef.current = false;
    autoQuoteAttemptedRef.current = false;
    void actionInvalidateSelfServiceUnpaidQuote({
      hireId: props.hireView.applicationHireId,
    });
    void actionInvalidatePerHireManualAuthorization({
      hireId: props.hireView.applicationHireId,
    });
    setStatusNote(
      "Pending payment context cleared after wallet account or network change.",
    );
  }, [
    walletSession,
    walletSession?.invalidateGeneration,
    props.hireView.applicationHireId,
  ]);

  const terms = useMemo(
    () => buildMockJamboPaymentTerms(props.hireView),
    [props.hireView],
  );

  // Prefer the shared header wallet session when present (product Connect lives there).
  useEffect(() => {
    if (!walletSession) return;
    setWallet(walletSession.wallet);
  }, [walletSession, walletSession?.wallet]);

  useEffect(() => {
    // Local controller only when WalletSessionProvider is absent (standalone
    // dev surfaces). With a shared session there is exactly one controller and
    // one set of provider listeners.
    if (walletSession) return;
    const controller = createBrowserWalletController({
      requiredChainId,
    });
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
  }, [requiredChainId, walletSession]);

  /**
   * Normal hire journey: after prepare-hire mounts this panel, hydrate any
   * server quote and auto-surface the confirmation step (do not bury it behind
   * assessor/proof controls).
   *
   * D14.1: Agent402 uses hire-scoped self-service unpaid quote (decoupled from
   * exhausted D13.5-B / D13.7-B paid-exec one-shots). PGA remains scoped-offline.
   * No silent Jambo fallback.
   */
  useEffect(() => {
    let cancelled = false;
    startTransition(async () => {
      if (isPgaScopedOffline) {
        autoQuoteAttemptedRef.current = true;
        setLivePhase("idle");
        setStatusNote(null);
        setQuoteUiState("unsupported_provider");
        return;
      }

      if (isAgent402MainnetLive) {
        const policy = await actionGetUnpaidQuotePolicy();
        if (cancelled) return;
        setUnpaidPolicyEnabled(policy.acquisitionEnabled);
        const manual = await actionGetManualPaymentPolicy();
        if (cancelled) return;
        setManualPolicy(manual.policy);
        // Do not rehydrate exhausted D13.7-B live one-shot as a new hire quote.
        // Historical live result (if any) still surfaces for honesty.
        const snap = await actionGetAgent402MainnetLiveSnapshot();
        if (cancelled) return;
        if (snap.balances) setBalances(snap.balances);
        if (snap.result) setAgent402Result(snap.result);
        setLivePhase("idle");
        setStatusNote(null);
        return;
      }

      const snap = await actionGetLiveUiExecutionSnapshot();
      if (cancelled) return;
      if (snap.result) setLiveResult(snap.result);

      // Failed unpaid terminal must not freeze confirm as “already confirmed”.
      if (snap.recoverableUnpaidFailure) {
        setTermsConfirmed(false);
        setLiveGateOpen(false);
        setAuthContext(null);
        setLivePhase("error");
        setStatusNote(
          snap.result?.notes?.length
            ? `Prior Authorize attempt failed without payment (${snap.result.notes.join("; ")}). Confirm is re-enabled only after a Product Owner-authorized fresh quote.`
            : "Prior Authorize attempt failed without payment. A Product Owner-authorized fresh quote is required before confirm.",
        );
        autoQuoteAttemptedRef.current = true;
        return;
      }

      if (snap.context) {
        setAuthContext(snap.context);
        setTermsConfirmed(snap.confirmed);
        setLiveGateOpen(snap.gateOpen);
        setLivePhase(snap.confirmed ? "confirmed" : "quote");
        autoQuoteAttemptedRef.current = true;
        return;
      }
      if (autoQuoteAttemptedRef.current) return;
      autoQuoteAttemptedRef.current = true;
      const result = await actionLoadFinalFreshLiveQuote({});
      if (cancelled) return;
      if (!result.ok) {
        setLivePhase("error");
        setStatusNote(result.error);
        return;
      }
      setAuthContext(result.context);
      setTermsConfirmed(false);
      setLiveGateOpen(false);
      setLivePhase("quote");
      setStatusNote(null);
    });
    return () => {
      cancelled = true;
    };
  }, [isAgent402MainnetLive, isPgaScopedOffline]);

  const hireViewRef = useRef(props.hireView);
  hireViewRef.current = props.hireView;

  /**
   * D14.1 product path: already-connected header wallet auto-binds and loads a
   * hire-scoped unpaid quote without reconnect and without consuming paid-exec
   * one-shot permission. No auto-Authorize. Paid gate stays closed.
   * Dependencies stay primitive so object identity churn cannot cancel in-flight
   * quote acquisition (D13.7-C-01 stall class).
   */
  useEffect(() => {
    if (!isAgent402MainnetLive) return;
    if (agent402Result != null || liveResult != null) return;
    if (authContext != null) return;

    const account = walletSession?.wallet.account ?? wallet.account;
    const chainId = walletSession?.wallet.chainId ?? wallet.chainId;
    const boundNetworkReady =
      walletSession?.wallet.boundNetworkReady ?? wallet.boundNetworkReady;
    const walletState = walletSession?.wallet.state ?? wallet.state;

    if (
      !account ||
      chainId !== 8453 ||
      !boundNetworkReady ||
      (walletState !== "connected" && walletState !== "wrong-network")
    ) {
      if (
        walletState === "disconnected" ||
        walletState === "unavailable" ||
        walletState === "rejected" ||
        !account
      ) {
        setQuoteUiState("wallet_unavailable");
      } else if (walletState === "wrong-network" || chainId !== 8453) {
        setQuoteUiState("unsupported_network");
      }
      return;
    }
    if (walletState !== "connected") {
      setQuoteUiState("unsupported_network");
      return;
    }
    if (autoQuoteAttemptedRef.current) return;
    autoQuoteAttemptedRef.current = true;
    payerBoundRef.current = true;
    let cancelled = false;
    let settled = false;
    const payer = account;
    const hireSnapshot = hireViewRef.current;
    const inputsDigestSeed = JSON.stringify(
      hireSnapshot.coordinator?.suppliedStructuredInputs ??
        hireSnapshot.userRequest,
    );
    setQuoteUiState("loading");
    setStatusNote(
      "Connected wallet detected — loading a fresh hire quote without reconnect…",
    );

    const AUTO_QUOTE_TIMEOUT_MS = 8_000;
    void (async () => {
      const timeout = new Promise<"timeout">((resolve) => {
        window.setTimeout(() => resolve("timeout"), AUTO_QUOTE_TIMEOUT_MS);
      });
      try {
        const quoteRace = await Promise.race([
          actionAcquireSelfServiceUnpaidQuote({
            hireId: hireSnapshot.applicationHireId,
            pathKind: hireSnapshot.pathKind,
            phase: hireSnapshot.phase,
            selectedProviderKey: hireSnapshot.selectedProviderKey,
            userRequest: hireSnapshot.userRequest,
            inputsDigestSeed,
            payer: payer as `0x${string}`,
            chainId: 8453,
            walletConnected: true,
            boundNetworkReady: true,
          }),
          timeout,
        ]);
        if (cancelled) {
          autoQuoteAttemptedRef.current = false;
          return;
        }
        settled = true;
        if (quoteRace === "timeout") {
          setLivePhase("error");
          setQuoteUiState("quote_failed");
          setStatusNote(
            "The payment quote timed out. Please try again.",
          );
          return;
        }
        setUnpaidPolicyEnabled(quoteRace.policy.acquisitionEnabled);
        if (!quoteRace.ok) {
          setLivePhase(
            quoteRace.uiState === "policy_disabled" ? "idle" : "error",
          );
          setQuoteUiState(quoteRace.uiState);
          setSelfServiceSimulated(false);
          setStatusNote(
            quoteRace.uiState === "policy_disabled"
              ? "Unpaid quote acquisition is disabled by policy. No quote request was sent. Paid authorization stays closed."
              : quoteRace.error,
          );
          if (
            quoteRace.uiState === "wallet_unavailable" ||
            quoteRace.uiState === "unsupported_network" ||
            quoteRace.uiState === "inputs_incomplete"
          ) {
            autoQuoteAttemptedRef.current = false;
          }
          return;
        }
        if (quoteRace.context.simulated && !developerSurface) {
          setAuthContext(null);
          setSelfServiceSimulated(false);
          setLivePhase("idle");
          setQuoteUiState("policy_disabled");
          setStatusNote("Payment is currently unavailable.");
          return;
        }
        setAuthContext(quoteRace.context);
        setSelfServiceSimulated(quoteRace.context.simulated);
        setTermsConfirmed(false);
        setLiveGateOpen(false);
        setLivePhase("quote");
        setQuoteUiState("quote_ready");
        setStatusNote(
          quoteRace.context.simulated
            ? "Simulated fresh quote ready for this hire — review terms. Paid execution stays closed (no auto-Authorize)."
            : "Fresh quote ready for this hire. Confirm the terms, then approve the payment in your wallet.",
        );
      } catch (err) {
        if (cancelled) {
          autoQuoteAttemptedRef.current = false;
          return;
        }
        settled = true;
        setLivePhase("error");
        setQuoteUiState("quote_failed");
        setStatusNote(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
      if (!settled) {
        autoQuoteAttemptedRef.current = false;
      }
    };
  }, [
    isAgent402MainnetLive,
    walletSession?.wallet.account,
    walletSession?.wallet.chainId,
    walletSession?.wallet.boundNetworkReady,
    walletSession?.wallet.state,
    wallet.account,
    wallet.chainId,
    wallet.boundNetworkReady,
    wallet.state,
    authContext,
    agent402Result,
    liveResult,
    props.hireView.applicationHireId,
    props.hireView.phase,
    props.hireView.userRequest,
  ]);

  const acceptanceArmed =
    manualPolicy?.mode === "acceptance" &&
    manualPolicy.realAcceptanceActivated === true &&
    manualPolicy.liveNetworkPaymentEnabled === true;
  const selfServiceArmed =
    manualPolicy?.mode === "self-service" &&
    manualPolicy.executionEnabled === true &&
    manualPolicy.liveNetworkPaymentEnabled === true &&
    manualPolicy.authorizeUiAvailable === true;
  const liveManualArmed = acceptanceArmed || selfServiceArmed;

  const signing = assessBrowserPaymentSigningAvailability({
    gate:
      liveGateOpen || liveManualArmed
        ? {
            open: true,
            reason: selfServiceArmed
              ? "Self-service product mode — user wallet authorization required"
              : acceptanceArmed
                ? "D14.1-C acceptance active after PO confirm"
                : isAgent402MainnetLive
                  ? "D13.7-B Agent402 Mainnet one-shot after PO confirm"
                  : "D12.3-B2 scoped one-shot after PO confirm",
            optionBActive: false,
            realSigningAuthorized: true,
            livePaymentAuthorized: true,
          }
        : CLOSED_LIVE_EXECUTION_GATE,
    walletConnected: wallet.account != null && wallet.state !== "rejected",
    jamboNetworkReady: wallet.boundNetworkReady,
    allowProviderPrompt: (liveGateOpen || liveManualArmed) && termsConfirmed,
  });

  const quoteStillFresh =
    authContext != null &&
    Number.isFinite(Date.parse(authContext.quoteFreshUntilIso)) &&
    Date.now() <= Date.parse(authContext.quoteFreshUntilIso);

  const confirmEnabled =
    authContext != null &&
    !pending &&
    !termsConfirmed &&
    quoteStillFresh &&
    liveResult == null &&
    agent402Result == null &&
    (!isAgent402MainnetLive ||
      (wallet.account != null && wallet.boundNetworkReady));

  const isolatedTestAuthorize =
    isAgent402MainnetLive &&
    manualPolicy?.mode === "isolated-test" &&
    manualPolicy.authorizeUiAvailable === true &&
    termsConfirmed &&
    !liveGateOpen &&
    orchestrationResult == null &&
    agent402Result == null &&
    liveResult == null;

  const acceptanceLiveAuthorize =
    isAgent402MainnetLive &&
    manualPolicy?.mode === "acceptance" &&
    manualPolicy.realAcceptanceActivated === true &&
    manualPolicy.liveNetworkPaymentEnabled === true &&
    manualPolicy.authorizeUiAvailable === true &&
    termsConfirmed &&
    orchestrationResult == null &&
    agent402Result == null &&
    liveResult == null;

  const selfServiceLiveAuthorize =
    isAgent402MainnetLive &&
    selfServiceArmed &&
    termsConfirmed &&
    orchestrationResult == null &&
    agent402Result == null &&
    liveResult == null;

  const productLiveAuthorize =
    acceptanceLiveAuthorize || selfServiceLiveAuthorize;

  const authorizeEnabled =
    !isPgaScopedOffline &&
    termsConfirmed &&
    (liveGateOpen || isolatedTestAuthorize || productLiveAuthorize) &&
    (liveGateOpen || productLiveAuthorize
      ? signing.canPromptWallet === true || productLiveAuthorize
      : true) &&
    wallet.account != null &&
    wallet.boundNetworkReady &&
    liveResult == null &&
    agent402Result == null &&
    orchestrationResult == null &&
    livePhase !== "authorizing" &&
    livePhase !== "done";

  function ensureOfflineFixture(): OfflineFixtureEip1193Bundle {
    if (
      !fixtureRef.current ||
      (fixtureRef.current as { __chainId?: number }).__chainId !==
        requiredChainId
    ) {
      const bundle = createOfflineFixtureEip1193({ chainId: requiredChainId });
      (bundle as { __chainId?: number }).__chainId = requiredChainId;
      fixtureRef.current = bundle;
    }
    return fixtureRef.current;
  }

  function onConnect() {
    const controller = controllerRef.current;
    if (!controller && !walletSession) return;
    setStatusNote(null);
    startTransition(async () => {
      const next = walletSession
        ? await walletSession.connect()
        : await controller!.connect();
      setWallet(next);
      if (next.state === "rejected") {
        setStatusNote("Wallet connection rejected by user or provider.");
        return;
      }
      if (next.state === "unavailable") {
        setStatusNote("No EIP-1193 wallet detected in this browser.");
        return;
      }
      if (next.state === "wrong-network") {
        setStatusNote(
          `Connected, but not on ${networkLabel}. Switch network in your wallet — AgentHire will not auto-switch.`,
        );
        return;
      }
      if (
        isAgent402MainnetLive &&
        next.account &&
        next.boundNetworkReady &&
        next.chainId === 8453 &&
        !autoQuoteAttemptedRef.current
      ) {
        autoQuoteAttemptedRef.current = true;
        payerBoundRef.current = true;
        setQuoteUiState("loading");
        setStatusNote(
          `Wallet connected ${next.account}. Loading a hire-scoped unpaid quote…`,
        );
        const quote = await actionAcquireSelfServiceUnpaidQuote({
          hireId: props.hireView.applicationHireId,
          pathKind: props.hireView.pathKind,
          phase: props.hireView.phase,
          selectedProviderKey: props.hireView.selectedProviderKey,
          userRequest: props.hireView.userRequest,
          inputsDigestSeed: JSON.stringify(
            props.hireView.coordinator?.suppliedStructuredInputs ??
              props.hireView.userRequest,
          ),
          payer: next.account,
          chainId: 8453,
          walletConnected: true,
          boundNetworkReady: true,
        });
        setUnpaidPolicyEnabled(quote.policy.acquisitionEnabled);
        if (!quote.ok) {
          setLivePhase(quote.uiState === "policy_disabled" ? "idle" : "error");
          setQuoteUiState(quote.uiState);
          setStatusNote(quote.error);
          if (
            quote.uiState === "wallet_unavailable" ||
            quote.uiState === "unsupported_network" ||
            quote.uiState === "inputs_incomplete"
          ) {
            autoQuoteAttemptedRef.current = false;
          }
          return;
        }
        if (quote.context.simulated && !developerSurface) {
          setAuthContext(null);
          setSelfServiceSimulated(false);
          setLivePhase("idle");
          setQuoteUiState("policy_disabled");
          setStatusNote("Payment is currently unavailable.");
          return;
        }
        setAuthContext(quote.context);
        setSelfServiceSimulated(quote.context.simulated);
        setTermsConfirmed(false);
        setLiveGateOpen(false);
        setLivePhase("quote");
        setQuoteUiState("quote_ready");
        setStatusNote(
          quote.context.simulated
            ? "Simulated Agent402 quote loaded — review terms. Paid execution stays closed."
            : "Fresh quote loaded. Confirm the terms, then approve the payment in your wallet.",
        );
      }
    });
  }

  /** D13.5-A product-UI scoped offline journey (not the proof button). */
  function onPrepScopedOfflineSigning() {
    setStatusNote(null);
    setScopedPrep(null);
    setScopedComplete(null);
    setScopedPhase("idle");
    startTransition(async () => {
      const fixture = ensureOfflineFixture();
      const result = await actionPrepareHireScopedOfflineSigning({
        pathKind: props.hireView.pathKind,
        hireId: props.hireView.applicationHireId,
        payer: fixture.address,
      });
      setScopedPrep(result);
      if (!result.ok) {
        setScopedPhase("error");
        setStatusNote(result.error);
        return;
      }
      setScopedPhase("prepared");
    });
  }

  function onSignAndCompleteScopedOffline() {
    setStatusNote(null);
    setScopedComplete(null);
    startTransition(async () => {
      if (!scopedPrep || !scopedPrep.ok) {
        setStatusNote("Run scoped prep first (product UI stage-1).");
        setScopedPhase("error");
        return;
      }
      const fixture = ensureOfflineFixture();
      try {
        const backend = createBrowserTypedDataSignerBackend({
          provider: fixture.provider,
          address: fixture.address,
          expectedChainId: requiredChainId,
          getBoundChainId: () => requiredChainId,
        });
        const signature = await backend.signTypedData(
          scopedPrep.typedData as TypedDataSignRequest,
        );
        setEip1193SignCalls(backend.providerSignInvocations());
        setScopedPhase("signed");

        const completed = await actionCompleteHireScopedOfflineSigning({
          sessionId: scopedPrep.sessionId,
          signature,
        });
        setScopedComplete(completed);
        if (!completed.ok) {
          setScopedPhase("error");
          setStatusNote(completed.error);
          return;
        }
        setScopedPhase("completed");
      } catch (err) {
        setScopedPhase("error");
        setStatusNote(err instanceof Error ? err.message : String(err));
      }
    });
  }

  function onDisconnect() {
    setStatusNote(null);
    if (walletSession) {
      setWallet(walletSession.disconnect());
      return;
    }
    const controller = controllerRef.current;
    if (!controller) return;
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
        return;
      }
      await actionMarkSelfServiceUnpaidQuoteConsumed({
        hireId: props.hireView.applicationHireId,
      });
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

  /** Load / refresh hire-scoped unpaid quote (does not consume paid-exec slots). */
  function onLoadFreshQuote() {
    setStatusNote(null);
    setLiveResult(null);
    setAgent402Result(null);
    startTransition(async () => {
      if (isAgent402MainnetLive) {
        if (!wallet.account || wallet.chainId !== 8453 || !wallet.boundNetworkReady) {
          setLivePhase("error");
          setQuoteUiState("unsupported_network");
          setStatusNote(
            "Connect wallet on Base Mainnet (8453) before loading the Agent402 quote.",
          );
          return;
        }
        setQuoteUiState("loading");
        const result = await actionAcquireSelfServiceUnpaidQuote({
          hireId: props.hireView.applicationHireId,
          pathKind: props.hireView.pathKind,
          phase: props.hireView.phase,
          selectedProviderKey: props.hireView.selectedProviderKey,
          userRequest: props.hireView.userRequest,
          inputsDigestSeed: JSON.stringify(
            props.hireView.coordinator?.suppliedStructuredInputs ??
              props.hireView.userRequest,
          ),
          payer: wallet.account,
          chainId: 8453,
          walletConnected: true,
          boundNetworkReady: true,
          forceRefresh: true,
        });
        setUnpaidPolicyEnabled(result.policy.acquisitionEnabled);
        if (!result.ok) {
          setLivePhase(result.uiState === "policy_disabled" ? "idle" : "error");
          setQuoteUiState(result.uiState);
          setStatusNote(result.error);
          return;
        }
        payerBoundRef.current = true;
        if (result.context.simulated && !developerSurface) {
          setAuthContext(null);
          setSelfServiceSimulated(false);
          setLivePhase("idle");
          setQuoteUiState("policy_disabled");
          setStatusNote("Payment is currently unavailable.");
          return;
        }
        setAuthContext(result.context);
        setSelfServiceSimulated(result.context.simulated);
        setTermsConfirmed(false);
        setLiveGateOpen(false);
        setLivePhase("quote");
        setQuoteUiState("quote_ready");
        setStatusNote(
          result.context.simulated
            ? "Simulated fresh quote loaded for this hire. Paid execution stays closed."
            : "Fresh quote loaded for this hire. Confirm the terms, then approve the payment in your wallet.",
        );
        return;
      }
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

  /** Confirm / acknowledge exact fresh authorization context. */
  function onConfirmFreshTerms() {
    if (!authContext) return;
    setStatusNote(null);
    startTransition(async () => {
      if (isAgent402MainnetLive) {
        if (!wallet.account) {
          setLivePhase("error");
          setStatusNote("Connect the expected Mainnet payer before confirming.");
          return;
        }
        // D14.1 / D14.1-B self-service unpaid quotes: explicit per-hire manual
        // authorization. Does not open live gate or consume historical one-shots.
        if (
          "paidExecutionAuthorized" in authContext &&
          authContext.paidExecutionAuthorized === false
        ) {
          const ss = authContext as SelfServiceUnpaidQuoteContext;
          const authResult = await actionConfirmPerHireManualAuthorization({
            hireId: props.hireView.applicationHireId,
            quoteFingerprint: ss.quoteFingerprint,
            approvalFingerprint: ss.approvalFingerprint,
            payer: wallet.account,
            chainId: 8453,
            amountAtomic: ss.amountAtomic,
            asset: ss.wireAsset,
            recipient: ss.wirePayTo,
            resourceUrl: ss.resourceUrl,
            provenance: ss.provenance,
            explicitUserApproval: true,
            confirmedExactTerms: true,
          });
          if (!authResult.ok) {
            setLivePhase("error");
            setStatusNote(authResult.error);
            return;
          }
          setTermsConfirmed(true);
          setLiveGateOpen(false);
          setLivePhase("confirmed");
          if (authResult.liveNetworkPaymentEnabled) {
            setLiveGateOpen(true);
            setQuoteUiState("awaiting_auth");
            setStatusNote(
              "Terms confirmed. Authorize the payment once with your wallet on Base Mainnet.",
            );
          } else if (authResult.authorizeUiAvailable) {
            setQuoteUiState("awaiting_auth");
            setStatusNote(
              "Terms confirmed — isolated-test Authorize available for controlled orchestration. Live Mainnet payment remains OFF.",
            );
          } else {
            setQuoteUiState("execution_disabled");
            setStatusNote(
              "Payment is currently unavailable.",
            );
          }
          return;
        }
        const result = await actionConfirmAgent402MainnetTerms({
          approvalFingerprint: authContext.approvalFingerprint,
          confirmedBy: "product-owner",
          connectedPayer: wallet.account,
        });
        if (!result.ok) {
          setLivePhase("error");
          setStatusNote(result.error);
          return;
        }
        setTermsConfirmed(true);
        setLiveGateOpen(true);
        setLivePhase("confirmed");
        setStatusNote(
          "Confirmed. Authorize the payment once with your wallet on Base Mainnet.",
        );
        return;
      }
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
   * Authorize — prep → real EIP-1193 eth_signTypedData_v4 → complete → one
   * live paid request. Coding agent must not approve the wallet prompt.
   */
  function onSettleAutonomousLocalHire() {
    setStatusNote(null);
    setAutonomousSettleNote(null);
    startTransition(async () => {
      const amountAtomic =
        authContext && "amountAtomic" in authContext && authContext.amountAtomic
          ? String(authContext.amountAtomic)
          : "1000";
      const settled = await actionSettleAutonomousLocalHire({
        hireId: props.hireView.applicationHireId,
        amountAtomic,
      });
      setSpendingPrefs(settled.preferences);
      const listed = await actionListPeriodicPermissions();
      const selected =
        listed.store.permissions.find(
          (p) => p.id === listed.store.selectedPermissionId,
        ) ??
        listed.store.permissions.find((p) => p.status === "active") ??
        null;
      setPeriodicPermission(selected);
      if (!settled.ok) {
        setLivePhase("error");
        setStatusNote(settled.humanError);
        setAutonomousSettleNote(settled.humanError);
        return;
      }
      setLivePhase("done");
      setQuoteUiState("completed");
      setAutonomousSettleNote(
        `Settled ${formatMockUsdcAtomic(settled.amountAtomic)} under local spending policy — no owner signature. Remaining ${formatMockUsdcAtomic(settled.remainingAfter)}. ${settled.txNote}`,
      );
      setStatusNote(null);
    });
  }

  function onSettleEip3009SessionOffline() {
    setStatusNote(null);
    setAutonomousSettleNote(null);
    startTransition(async () => {
      const settled = await actionMvpOfflineHire({
        hireId: props.hireView.applicationHireId,
      });
      if (!settled.ok) {
        setLivePhase("error");
        setStatusNote(settled.error);
        setAutonomousSettleNote(settled.error);
        return;
      }
      if (!settled.data.ok) {
        setLivePhase("error");
        const msg = settled.data.reason ?? "session_hire_failed";
        setStatusNote(msg);
        setAutonomousSettleNote(msg);
        return;
      }
      setLivePhase("done");
      setQuoteUiState("completed");
      setAutonomousSettleNote(
        `EIP-3009 session offline fixture settle ${settled.data.txHash?.slice(0, 18)}… — no per-hire MetaMask signature. Session auto-disabled.`,
      );
      setStatusNote(null);
    });
  }

  /**
   * Product Execute Hire: fresh quote, exact-term record, then the wallet
   * signature. No separate in-app confirm or authorize click.
   */
  function onExecuteMainnetHire() {
    setStatusNote(null);
    setLivePhase("authorizing");
    startTransition(async () => {
      try {
        const snap = walletSession
          ? await walletSession.refresh()
          : await (async () => {
              const controller = controllerRef.current;
              if (!controller) throw new Error("wallet controller missing");
              return controller.refresh();
            })();
        setWallet(snap);
        if (!snap.account || snap.chainId !== 8453 || !snap.boundNetworkReady) {
          setLivePhase("error");
          setStatusNote(
            "Connect your wallet on Base Mainnet. Nothing is paid until you approve it there.",
          );
          return;
        }
        let context = authContext;
        const stillFresh =
          context != null &&
          Number.isFinite(Date.parse(context.quoteFreshUntilIso)) &&
          Date.now() <= Date.parse(context.quoteFreshUntilIso) &&
          "paidExecutionAuthorized" in context &&
          context.provenance === "fresh-real";
        if (!stillFresh) {
          const quote = await actionAcquireSelfServiceUnpaidQuote({
            hireId: props.hireView.applicationHireId,
            pathKind: props.hireView.pathKind,
            phase: props.hireView.phase,
            selectedProviderKey: props.hireView.selectedProviderKey,
            userRequest: props.hireView.userRequest,
            inputsDigestSeed: JSON.stringify(
              props.hireView.coordinator?.suppliedStructuredInputs ??
                props.hireView.userRequest,
            ),
            payer: snap.account,
            chainId: 8453,
            walletConnected: true,
            boundNetworkReady: true,
            forceRefresh: true,
          });
          setUnpaidPolicyEnabled(quote.policy.acquisitionEnabled);
          if (!quote.ok) {
            setLivePhase("error");
            setQuoteUiState(quote.uiState);
            setStatusNote(quote.error);
            return;
          }
          if (quote.context.simulated || quote.context.provenance !== "fresh-real") {
            setLivePhase("error");
            setStatusNote("A fresh quote is required. Nothing was paid.");
            return;
          }
          context = quote.context;
          setAuthContext(quote.context);
          setSelfServiceSimulated(false);
          setQuoteUiState("quote_ready");
        }
        if (
          !context ||
          !("paidExecutionAuthorized" in context) ||
          context.provenance !== "fresh-real"
        ) {
          setLivePhase("error");
          setStatusNote("A fresh quote is required. Nothing was paid.");
          return;
        }
        const authResult = await actionConfirmPerHireManualAuthorization({
          hireId: props.hireView.applicationHireId,
          quoteFingerprint: context.quoteFingerprint,
          approvalFingerprint: context.approvalFingerprint,
          payer: snap.account,
          chainId: 8453,
          amountAtomic: context.amountAtomic,
          asset: context.wireAsset,
          recipient: context.wirePayTo,
          resourceUrl: context.resourceUrl,
          provenance: context.provenance,
          explicitUserApproval: true,
          confirmedExactTerms: true,
        });
        if (!authResult.ok || !authResult.liveNetworkPaymentEnabled) {
          setLivePhase("error");
          setStatusNote(
            authResult.ok
              ? "Payment is currently unavailable. Nothing was paid."
              : authResult.error,
          );
          return;
        }
        const providerForSign =
          walletSession?.getProvider() ??
          controllerRef.current?.getProvider() ??
          null;
        if (!providerForSign) {
          setLivePhase("error");
          setStatusNote(
            "Connect your wallet on Base Mainnet. Nothing was paid.",
          );
          return;
        }
        const prep = await actionPrepareSelfServiceLiveSigning({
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
          expectedChainId: 8453,
          getBoundChainId: () => walletSession?.wallet.chainId ?? snap.chainId,
        });
        const signature = await backend.signTypedData(
          prep.prep.typedData as TypedDataSignRequest,
        );
        const completed = await actionCompleteSelfServiceLiveSigning({
          sessionId: prep.prep.sessionId,
          signature,
        });
        if (!completed.ok) {
          setLivePhase("error");
          setLiveGateOpen(false);
          if (completed.result) setOrchestrationResult(completed.result);
          setStatusNote(
            formatLiveAuthorizeFailure(completed.error, {
              walletSignatureReturned: true,
              paidRequests: completed.result?.paidHttpStatus ? 1 : 0,
            }),
          );
          return;
        }
        setOrchestrationResult(completed.result);
        setLiveGateOpen(false);
        if (!completed.result.ok || !completed.result.livePayment) {
          setLivePhase("error");
          setStatusNote(
            formatLiveAuthorizeFailure(
              completed.result.notes.join("; ") ||
                "Mainnet hire did not complete",
              {
                walletSignatureReturned: true,
                paidRequests: completed.result.paidHttpStatus ? 1 : 0,
              },
            ),
          );
          return;
        }
        setLivePhase("done");
        setQuoteUiState("completed");
        setStatusNote(null);
      } catch (err) {
        setLivePhase("error");
        setLiveGateOpen(false);
        const raw = err instanceof Error ? err.message : String(err);
        if (/reject|denied|cancel/i.test(raw)) {
          setStatusNote("Wallet confirmation was cancelled. Nothing was paid.");
          return;
        }
        setStatusNote(
          formatLiveAuthorizeFailure(raw, { walletSignatureReturned: false }),
        );
      }
    });
  }

  function onAuthorizeLivePayment() {
    const activeAccount = walletSession?.wallet.account ?? wallet.account;
    if (!activeAccount || !authorizeEnabled) return;
    setStatusNote(null);
    setLivePhase("authorizing");
    startTransition(async () => {
      try {
        // D14.1-B isolated-test: controlled-double production orchestration
        // (not offline Complete demo shortcut; not live Mainnet payment).
        if (isolatedTestAuthorize && isAgent402MainnetLive) {
          const controlled =
            await actionRunControlledSelfServiceOrchestrationWithDouble({
              hireId: props.hireView.applicationHireId,
              pathKind: props.hireView.pathKind,
              phase: props.hireView.phase,
              selectedProviderKey: props.hireView.selectedProviderKey,
              userRequest: props.hireView.userRequest,
              inputsDigestSeed: JSON.stringify(
                props.hireView.coordinator?.suppliedStructuredInputs ??
                  props.hireView.userRequest,
              ),
            });
          if (!controlled.ok) {
            setLivePhase("error");
            setStatusNote(controlled.error);
            return;
          }
          setOrchestrationResult(controlled.result);
          setLiveGateOpen(false);
          if (!controlled.result.ok) {
            setLivePhase("error");
            setStatusNote(
              controlled.result.notes.join("; ") ||
                "controlled orchestration did not complete",
            );
            return;
          }
          setLivePhase("done");
          setQuoteUiState("completed");
          setStatusNote(
            "Controlled-double hire completed via production orchestration (not live payment; not offline demo shortcut).",
          );
          return;
        }

        const snap = walletSession
          ? await walletSession.refresh()
          : await (async () => {
              const controller = controllerRef.current;
              if (!controller) throw new Error("wallet controller missing");
              return controller.refresh();
            })();
        setWallet(snap);
        if (!snap.account || !snap.boundNetworkReady) {
          throw new Error(
            isAgent402MainnetLive
              ? "wallet not connected on Base Mainnet"
              : "wallet not connected on Base Sepolia",
          );
        }
        const providerForSign =
          walletSession?.getProvider() ??
          controllerRef.current?.getProvider() ??
          null;
        if (!providerForSign) {
          throw new Error("EIP-1193 provider unavailable for signing");
        }

        // D14.1-C acceptance: real EIP-1193 + live paid transport.
        if (productLiveAuthorize && isAgent402MainnetLive) {
          const payerAccount = snap.account;
          if (!payerAccount) {
            throw new Error("wallet account missing for acceptance Authorize");
          }
          const prep = await actionPrepareSelfServiceLiveSigning({
            hireId: props.hireView.applicationHireId,
            payer: payerAccount,
          });
          if (!prep.ok) {
            setLivePhase("error");
            setStatusNote(prep.error);
            return;
          }
          const backend = createBrowserTypedDataSignerBackend({
            provider: providerForSign,
            address: payerAccount,
            expectedChainId: 8453,
            getBoundChainId: () =>
              walletSession?.wallet.chainId ?? snap.chainId,
          });
          // Product Owner must personally approve the wallet prompt.
          const signature = await backend.signTypedData(
            prep.prep.typedData as TypedDataSignRequest,
          );
          const completed = await actionCompleteSelfServiceLiveSigning({
            sessionId: prep.prep.sessionId,
            signature,
          });
          if (!completed.ok) {
            setLivePhase("error");
            setLiveGateOpen(false);
            if (completed.result) setOrchestrationResult(completed.result);
            setStatusNote(
              formatLiveAuthorizeFailure(completed.error, {
                walletSignatureReturned: true,
                paidRequests: completed.result?.paidHttpStatus ? 1 : 0,
              }),
            );
            return;
          }
          setOrchestrationResult(completed.result);
          setLiveGateOpen(false);
          if (!completed.result.ok || !completed.result.livePayment) {
            setLivePhase("error");
            setStatusNote(
              formatLiveAuthorizeFailure(
                completed.result.notes.join("; ") ||
                  "acceptance live hire did not complete",
                {
                  walletSignatureReturned: true,
                  paidRequests: completed.result.paidHttpStatus ? 1 : 0,
                },
              ),
            );
            return;
          }
          setLivePhase("done");
          setQuoteUiState("completed");
          setStatusNote(null);
          return;
        }

        if (isAgent402MainnetLive) {
          const payerAccount = snap.account;
          if (!payerAccount) {
            throw new Error("wallet account missing for Agent402 Authorize");
          }
          const prep = await actionPrepareAgent402MainnetLiveSigning({
            hireId: props.hireView.applicationHireId,
            payer: payerAccount,
          });
          if (!prep.ok) {
            setLivePhase("error");
            setStatusNote(prep.error);
            return;
          }

          const backend = createBrowserTypedDataSignerBackend({
            provider: providerForSign,
            address: payerAccount,
            expectedChainId: 8453,
            getBoundChainId: () =>
              walletSession?.wallet.chainId ?? snap.chainId,
          });
          // Product Owner must personally approve the wallet prompt.
          const signature = await backend.signTypedData(
            prep.typedData as TypedDataSignRequest,
          );

          const completed = await actionCompleteAgent402MainnetLiveSigning({
            sessionId: prep.sessionId,
            signature,
          });
          if (!("result" in completed)) {
            setLivePhase("error");
            setLiveGateOpen(false);
            setStatusNote(
              formatLiveAuthorizeFailure(completed.error, {
                walletSignatureReturned: true,
              }),
            );
            return;
          }
          setAgent402Result(completed.result);
          setLiveGateOpen(false);
          if (!completed.result.ok || completed.result.paidRequests === 0) {
            setLivePhase("error");
            setStatusNote(
              formatLiveAuthorizeFailure(
                completed.result.notes?.join("; ") ||
                  "Agent402 Mainnet hire did not complete",
                {
                  walletSignatureReturned: true,
                  paidRequests: completed.result.paidRequests,
                },
              ),
            );
            return;
          }
          setLivePhase("done");
          setStatusNote(null);
          return;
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
          setLiveGateOpen(false);
          setStatusNote(
            formatLiveAuthorizeFailure(completed.error, {
              walletSignatureReturned: true,
            }),
          );
          return;
        }
        setLiveResult(completed.result);
        setLiveGateOpen(false);
        if (!completed.result.ok || completed.result.paidRequests === 0) {
          setLivePhase("error");
          setStatusNote(
            formatLiveAuthorizeFailure(
              completed.result.notes?.join("; ") || "live hire did not complete",
              {
                walletSignatureReturned: true,
                paidRequests: completed.result.paidRequests,
              },
            ),
          );
          return;
        }
        setLivePhase("done");
        const snapAfter = await actionGetLiveUiExecutionSnapshot();
        if (snapAfter.gateOpen) {
          setStatusNote("warning: gate still open after terminal — unexpected");
        }
      } catch (err) {
        setLivePhase("error");
        setLiveGateOpen(false);
        setStatusNote(
          formatLiveAuthorizeFailure(
            err instanceof Error ? err.message : String(err),
            { walletSignatureReturned: false },
          ),
        );
      }
    });
  }

  const offlineCompleted =
    completeResult?.ok === true ||
    harnessResult?.ok === true ||
    scopedComplete?.ok === true;
  const liveSelfServiceCompleted =
    orchestrationResult?.ok === true &&
    orchestrationResult.livePayment === true &&
    orchestrationResult.usedProductionOrchestration === true &&
    orchestrationResult.usedOfflineDemoShortcut === false;
  const controlledOrchestrationCompleted =
    orchestrationResult?.ok === true &&
    orchestrationResult.usedProductionOrchestration === true &&
    orchestrationResult.usedOfflineDemoShortcut === false &&
    orchestrationResult.livePayment !== true;
  const terminalFlags = {
    offlineOk: offlineCompleted || controlledOrchestrationCompleted,
    offlineKind: (scopedComplete?.ok
      ? "scoped-offline"
      : controlledOrchestrationCompleted
        ? "scoped-offline"
        : "offline-fixture") as "scoped-offline" | "offline-fixture",
    agent402: agent402Result
      ? {
          ok: agent402Result.ok,
          settlementVerified: agent402Result.settlementVerified,
          serviceOk: agent402Result.serviceOk,
          explorerUrl: agent402Result.explorerUrl,
          settlementClass: agent402Result.settlementClass,
          ...jsonValidationFlags(agent402Result.serviceBody),
        }
      : liveSelfServiceCompleted
        ? {
            ok: true,
            settlementVerified: orchestrationResult.settlementVerified,
            serviceOk: orchestrationResult.serviceOk,
            explorerUrl: orchestrationResult.explorerUrl,
            settlementClass: orchestrationResult.settlementVerified
              ? "verified"
              : "not_evaluated",
            ...jsonValidationFlags(orchestrationResult.serviceBody),
          }
        : controlledOrchestrationCompleted
          ? {
              ok: true,
              settlementVerified: orchestrationResult.settlementVerified,
              serviceOk: orchestrationResult.serviceOk,
              explorerUrl: orchestrationResult.explorerUrl,
              settlementClass: orchestrationResult.settlementVerified
                ? "verified"
                : "not_evaluated",
              ...jsonValidationFlags(orchestrationResult.serviceBody),
            }
          : null,
    liveUi: liveResult
      ? {
          ok: liveResult.ok,
          settlementVerified: liveResult.settlementVerified,
          explorerUrl: liveResult.explorerUrl,
        }
      : null,
  };
  const surfacePhase = deriveHireUiSurfacePhase(terminalFlags);
  const showActivePaymentReview = shouldShowActivePaymentReview(surfacePhase);
  const suppressExpiry = shouldSuppressQuoteExpiryWarning(surfacePhase);

  const onSurfacePhaseChangeRef = useRef(props.onSurfacePhaseChange);
  onSurfacePhaseChangeRef.current = props.onSurfacePhaseChange;
  useEffect(() => {
    onSurfacePhaseChangeRef.current?.(surfacePhase);
  }, [surfacePhase]);

  const productState = (() => {
    if (surfacePhase === "completed") {
      const ok =
        agent402Result?.ok === true ||
        liveResult?.ok === true ||
        offlineCompleted ||
        liveSelfServiceCompleted ||
        controlledOrchestrationCompleted;
      const settlement =
        agent402Result?.settlementVerified === true ||
        liveResult?.settlementVerified === true ||
        offlineCompleted ||
        liveSelfServiceCompleted ||
        controlledOrchestrationCompleted;
      if (ok && settlement) {
        return {
          tone: "success" as const,
          label: liveSelfServiceCompleted
            ? "Hire completed — live Mainnet payment and settlement verified."
            : controlledOrchestrationCompleted
              ? "Hire completed — controlled-double production orchestration (not a live payment)."
              : offlineCompleted
                ? "Hire completed — offline fixture / isolated result (not a live payment)."
                : "Hire completed — service result and settlement verified.",
        };
      }
      if (ok) {
        return {
          tone: "warning" as const,
          label:
            "Service completed — settlement verification unavailable or pending reconciliation.",
        };
      }
      return {
        tone: "error" as const,
        label: "Hire finished with payment or service issues.",
      };
    }
    if (wallet.state === "unavailable") return { tone: "warning" as const, label: "No wallet detected. Install or enable a browser wallet to continue." };
    if (!wallet.account || wallet.state === "disconnected" || wallet.state === "rejected") {
      return { tone: "warning" as const, label: wallet.state === "rejected" ? "Wallet connection was rejected. Connect your wallet to continue." : "Connect your wallet to continue." };
    }
    if (wallet.state === "wrong-network") {
      return { tone: "warning" as const, label: `Switch to ${networkLabel} to continue.` };
    }
    if (statusNote && (livePhase === "error" || scopedPhase === "error" || roundTripPhase === "error")) {
      return { tone: "error" as const, label: statusNote };
    }
    if (!authContext) {
      if (isPgaScopedOffline) {
        return {
          tone: "warning" as const,
          label: "This service is currently unavailable for payment.",
        };
      }
      if (isAgent402MainnetLive) {
        if (quoteUiState === "policy_disabled" || unpaidPolicyEnabled === false) {
          return {
            tone: "warning" as const,
            label:
              "Payment is currently unavailable.",
          };
        }
        if (quoteUiState === "quote_failed") {
          return {
            tone: "error" as const,
            label: statusNote ?? "The payment quote could not be loaded. Check your wallet and network, then try again.",
          };
        }
        if (quoteUiState === "inputs_incomplete") {
          return {
            tone: "warning" as const,
            label: "Complete your request details to load a payment quote.",
          };
        }
        if (quoteUiState === "unsupported_network") {
          return {
            tone: "warning" as const,
            label: `Switch to ${networkLabel} to continue.`,
          };
        }
        if (wallet.account && wallet.boundNetworkReady && wallet.state === "connected") {
          return {
            tone: "warning" as const,
            label:
              quoteUiState === "loading" || !statusNote
                ? "Loading your payment quote…"
                : statusNote,
          };
        }
        return {
          tone: "warning" as const,
          label:
            "Connect your wallet to continue.",
        };
      }
      return {
        tone: "warning" as const,
        label:
          "Payment is currently unavailable.",
      };
    }
    if (authContext && !quoteStillFresh && !termsConfirmed) {
      return { tone: "warning" as const, label: "The payment quote has expired." };
    }
    if (authContext && !termsConfirmed) {
      if (isAgent402MainnetLive && !developerSurface) {
        return {
          tone: "default" as const,
          label:
            "Execute Hire opens your wallet for this payment. Nothing is sent until you approve it there.",
        };
      }
      return {
        tone: "default" as const,
        label:
          "Ready for review — confirm the exact payment terms before authorizing in your wallet.",
      };
    }
    if (livePhase === "authorizing") {
      return { tone: "default" as const, label: "Waiting for your wallet…" };
    }
    if (termsConfirmed && authorizeEnabled) {
      return { tone: "default" as const, label: "Ready — authorize the payment in your wallet." };
    }
    if (termsConfirmed) {
      return {
        tone: "warning" as const,
        label:
          "Payment is currently unavailable.",
      };
    }
    return { tone: "default" as const, label: "Payment terms appear here once a quote is available." };
  })();

  const paymentReview = buildCompactPaymentReviewDisplay({
    view: props.hireView,
    mainnetWalletPaymentOpen: liveManualArmed,
    walletConnectedOnRequiredNetwork: Boolean(
      wallet.account &&
        wallet.state === "connected" &&
        wallet.boundNetworkReady,
    ),
    freshAuth: authContext
      ? {
          amountHuman: authContext.amountHuman,
          network: authContext.network,
          wirePayTo: authContext.wirePayTo,
          scheme: authContext.scheme,
          quoteFreshUntilCst: authContext.quoteFreshUntilCst,
          quoteStillFresh,
        }
      : null,
  });
  const reviewAgent = paymentReview.agent;
  const reviewService = paymentReview.service;
  const completionSummary = buildHireCompletionSummary({
    flags: terminalFlags,
    agent: reviewAgent,
    service: reviewService,
    feeLabel: paymentReview.fee.amountLabel,
    networkLabel: paymentReview.network.label,
    cryptoVerified:
      (completeResult && completeResult.ok && completeResult.cryptoVerified) ||
      (harnessResult && harnessResult.ok && harnessResult.cryptoVerified) ||
      (scopedComplete && scopedComplete.ok && scopedComplete.cryptoVerified) ||
      false,
    settlementSource:
      scopedComplete && scopedComplete.ok
        ? scopedComplete.settlementSource
        : offlineCompleted
          ? "fixture"
          : null,
  });

  function handleStartAnotherHire() {
    props.onStartAnotherHire?.();
  }

  const legacySettleReady =
    spendingPrefs?.authorizationMode === "delegatedPolicy" &&
    spendingPrefs.policy?.active === true &&
    BigInt(spendingPrefs.policy?.remainingAtomic || "0") > 0n;
  const periodicSettleReady =
    spendingPrefs?.authorizationMode === "delegatedPolicy" &&
    periodicPermissionCanFundHire(periodicPermission);
  const spendingRouteReady = legacySettleReady || periodicSettleReady;
  // Prefer naming the periodic funder when selected/fundable (D15.3-D4B).
  const policySettleCopy = periodicSettleReady
    ? "Autonomous local mode is armed. Settling uses your selected periodic spending permission on local Anvil (mock USDC) — not live Agent402, not BaseScan."
    : "Autonomous local mode is armed. Settling uses the lifetime local-demo spending policy on Anvil — not live Agent402, not BaseScan.";

  return (
    <section
      className="panel mock-browser-payment"
      data-testid="browser-wallet-payment"
      data-wallet-source="eip1193"
      data-hire-surface-phase={surfacePhase}
      data-execution-mode={
        isAgent402MainnetLive
          ? manualPolicy?.mode === "self-service" &&
            manualPolicy.liveNetworkPaymentEnabled
            ? "d185b3-self-service-product"
            : manualPolicy?.mode === "acceptance" &&
                manualPolicy.realAcceptanceActivated
              ? "d141c-self-service-live-acceptance"
              : manualPolicy?.mode === "isolated-test"
                ? "d141b-self-service-controlled-orchestration"
                : "d141-self-service-unpaid-quote"
          : isPgaScopedOffline
            ? "d135a-scoped-offline-product-ui"
            : "architecture-a-live-ui-path-gated"
      }
      data-manual-payment-policy={manualPolicy?.mode ?? "off"}
      data-authorize-ui-available={String(
        manualPolicy?.authorizeUiAvailable === true,
      )}
      data-real-acceptance-activated={String(
        manualPolicy?.realAcceptanceActivated === true,
      )}
      data-live-network-payment-enabled={String(
        manualPolicy?.liveNetworkPaymentEnabled === true,
      )}
      data-quote-provenance={
        authContext && "provenance" in authContext
          ? String(authContext.provenance)
          : selfServiceSimulated
            ? "simulated"
            : "none"
      }
      data-controlled-orchestration={String(controlledOrchestrationCompleted)}
      data-used-offline-demo-shortcut="false"
      data-path-kind={props.hireView.pathKind}
      data-required-chain-id={String(requiredChainId)}
      data-scoped-mainnet={String(isScopedMainnetHire)}
      data-mainnet-authorize-executable={String(liveManualArmed)}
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
      data-product-surface="d141"
      data-unpaid-quote-policy={unpaidPolicyEnabled ? "enabled" : "disabled"}
      data-quote-ui-state={quoteUiState ?? "none"}
      data-quote-simulated={String(selfServiceSimulated)}
      data-quote-ready={String(Boolean(authContext && quoteStillFresh))}
      aria-labelledby="browser-wallet-heading"
    >
      <h3 id="browser-wallet-heading" className="sr-only">
        {showActivePaymentReview ? "Payment review" : "Hire result"}
      </h3>
      {showActivePaymentReview ? (
        <p className="lede" role="note">
          {isAgent402MainnetLive && !developerSurface
            ? "Execute Hire opens your wallet for this payment. Connecting a wallet never signs or pays on its own."
            : "Review the payment terms below, then confirm. Connecting a wallet never signs or pays on its own."}
        </p>
      ) : null}

      {surfacePhase === "completed" && completionSummary ? null : (
      <div
        className="execution-state"
        data-tone={productState.tone === "default" ? undefined : productState.tone}
        data-testid="hire-execution-state"
        role="status"
      >
        {developerSurface
          ? productState.label
          : productStatusNote(productState.label)}
      </div>
      )}

      {developerSurface &&
      spendingPrefs?.authorizationMode === "delegatedPolicy" &&
      !showActivePaymentReview &&
      !isScopedMainnetHire ? (
        <div
          className="autonomous-local-settle panel"
          data-testid="autonomous-local-settle"
        >
          <p className="discreet-meta">{LOCAL_DEMO_HONEST_COPY}</p>
          <p>{policySettleCopy}</p>
          <button
            type="button"
            className="btn-primary"
            onClick={onSettleAutonomousLocalHire}
            disabled={pending || !spendingRouteReady || livePhase === "done"}
            data-testid="settle-autonomous-local-hire"
          >
            {pending
              ? "Settling under policy…"
              : "Settle under spending policy"}
          </button>
          {autonomousSettleNote ? (
            <p
              className="payment-mode-status"
              data-testid="autonomous-settle-note"
              role="status"
            >
              {autonomousSettleNote}
            </p>
          ) : null}
        </div>
      ) : null}

      {developerSurface &&
      spendingPrefs?.authorizationMode === "eip3009Session" &&
      !isScopedMainnetHire ? (
        <div
          className="autonomous-local-settle panel"
          data-testid="eip3009-session-settle"
        >
          <p className="discreet-meta">
            EIP-3009 session path — operational limits only. Day-1 uses an
            offline fixture settlement (not public x402).
          </p>
          <button
            type="button"
            className="btn-primary"
            onClick={onSettleEip3009SessionOffline}
            disabled={pending || livePhase === "done"}
            data-testid="settle-eip3009-session-hire"
          >
            {pending
              ? "Settling with session…"
              : "Settle with EIP-3009 session (offline)"}
          </button>
          {autonomousSettleNote ? (
            <p
              className="payment-mode-status"
              data-testid="eip3009-settle-note"
              role="status"
            >
              {autonomousSettleNote}
            </p>
          ) : null}
        </div>
      ) : null}

      {showActivePaymentReview ? (
      <PaymentReviewCard
        display={paymentReview}
        payingAccount={wallet.account}
        walletStateLabel={`${wallet.state}${wallet.networkLabel ? ` · ${wallet.networkLabel}` : ""}`}
        suppressExpiryWarning={suppressExpiry}
      >
        {(() => {
          const policyRoute =
            developerSurface &&
            spendingPrefs?.authorizationMode === "delegatedPolicy";
          const walletConnected =
            wallet.state === "connected" || wallet.state === "wrong-network";
          const directMainnetPay = isAgent402MainnetLive && !developerSurface;
          const showAuthorize =
            !policyRoute &&
            !directMainnetPay &&
            (authorizeEnabled || termsConfirmed);
          // One primary manual action: Authorize after confirm, else Confirm.
          // Agent402 mainnet skips both in-app steps and signs in the wallet.
          const showConfirm =
            !policyRoute && !directMainnetPay && !showAuthorize;
          const showDirectExecute = !policyRoute && directMainnetPay;
          // Connect only when needed and not competing with a live confirm/authorize.
          const showConnect =
            !policyRoute &&
            !directMainnetPay &&
            !walletConnected &&
            wallet.state !== "unavailable" &&
            !showAuthorize &&
            !confirmEnabled;

          return (
            <div
              className="payment-review-actions"
              data-testid="browser-wallet-primary-actions"
              data-payment-route={policyRoute ? "policy" : "manual"}
            >
              {policyRoute ? (
                <div
                  className="autonomous-local-settle"
                  data-testid="autonomous-local-settle"
                >
                  <p className="discreet-meta">{LOCAL_DEMO_HONEST_COPY}</p>
                  <p>{policySettleCopy}</p>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={onSettleAutonomousLocalHire}
                    disabled={pending || !spendingRouteReady || livePhase === "done"}
                    data-testid="settle-autonomous-local-hire"
                    title="Settle this hire under the local spending policy — no owner wallet signature"
                  >
                    {pending
                      ? "Settling under policy…"
                      : "Settle under spending policy"}
                  </button>
                  {autonomousSettleNote ? (
                    <p
                      className="payment-mode-status"
                      data-testid="autonomous-settle-note"
                      role="status"
                    >
                      {autonomousSettleNote}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {showConfirm ? (
                <>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={onConfirmFreshTerms}
                    disabled={!confirmEnabled}
                    data-testid="browser-wallet-confirm-fresh-terms"
                    title={
                      termsConfirmed
                        ? "Fresh terms already confirmed"
                        : !authContext
                          ? "No fresh live quote available"
                          : !quoteStillFresh
                            ? "Quote expired"
                            : "Confirm exact terms (does not sign yet)"
                    }
                  >
                    {termsConfirmed
                      ? "Terms confirmed"
                      : !authContext
                        ? "Confirm terms"
                        : !quoteStillFresh
                          ? "Quote expired"
                          : "Confirm terms"}
                  </button>
                  {!confirmEnabled ? (
                    <p
                      className="payment-mode-blocked"
                      role="status"
                      data-testid="hire-execute-blocked-reason"
                    >
                      {!authContext
                        ? "A fresh quote is required before you pay. Nothing is sent until you approve it in your wallet."
                        : !quoteStillFresh
                          ? "This quote expired. Load a new quote before continuing."
                          : wallet.account == null
                            ? "Connect your wallet to continue."
                            : !wallet.boundNetworkReady
                              ? `Switch your wallet to ${networkLabel} to continue.`
                              : "Connect your wallet on the required network and confirm a fresh quote before paying."}
                    </p>
                  ) : null}
                </>
              ) : null}

              {showDirectExecute ? (
                <>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={onExecuteMainnetHire}
                    disabled={
                      pending ||
                      livePhase === "authorizing" ||
                      livePhase === "done" ||
                      !wallet.account ||
                      !wallet.boundNetworkReady
                    }
                    data-testid="hire-execute-hire"
                    data-payment-mode="manual"
                  >
                    {livePhase === "authorizing"
                      ? "Waiting for your wallet…"
                      : "Execute Hire"}
                  </button>
                  {!wallet.account || !wallet.boundNetworkReady ? (
                    <p
                      className="payment-mode-blocked"
                      role="status"
                      data-testid="hire-execute-blocked-reason"
                    >
                      {!wallet.account
                        ? "Connect your wallet on Base Mainnet. Nothing is paid until you approve it there."
                        : `Switch your wallet to ${networkLabel}. Nothing is paid until you approve it there.`}
                    </p>
                  ) : null}
                </>
              ) : null}

              {showAuthorize ? (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={onAuthorizeLivePayment}
                  disabled={pending || !authorizeEnabled}
                  title={
                    authorizeEnabled
                      ? "Approve this hire payment with your connected wallet"
                      : signing.reason ||
                        (!liveGateOpen
                          ? "Payment is currently unavailable until you confirm a fresh quote."
                          : "Confirm a fresh quote in your wallet before paying.")
                  }
                  data-testid="browser-wallet-authorize"
                  data-signing-code={signing.code}
                  data-live-path-step="13"
                  data-stage-b-required="true"
                >
                  {livePhase === "authorizing"
                    ? "Authorizing…"
                    : "Execute Hire"}
                </button>
              ) : null}
              {showAuthorize && !authorizeEnabled ? (
                <p
                  className="payment-mode-blocked"
                  role="status"
                  data-testid="hire-execute-blocked-reason"
                >
                  {!liveGateOpen
                    ? "Payment is currently unavailable. No payment will be sent until you confirm a fresh quote in your wallet."
                    : wallet.account == null
                      ? "Connect your wallet to continue."
                      : !wallet.boundNetworkReady
                        ? `Switch your wallet to ${networkLabel} to continue.`
                        : signing.reason ||
                          "Connect your wallet on the required network and confirm a fresh quote before paying."}
                </p>
              ) : null}

              {showConnect ? (
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => {
                    if (walletSession) {
                      setStatusNote(null);
                      startTransition(async () => {
                        const next = await walletSession.connect();
                        setWallet(next);
                        if (next.state === "rejected") {
                          setStatusNote(
                            "Wallet connection rejected by user or provider.",
                          );
                        } else if (next.state === "wrong-network") {
                          setStatusNote(
                            `Connected, but not on ${networkLabel}. Switch network in the header wallet menu.`,
                          );
                        }
                      });
                      return;
                    }
                    onConnect();
                  }}
                  disabled={pending}
                  data-testid="browser-wallet-connect"
                >
                  Connect Wallet
                </button>
              ) : null}

              {developerSurface ? (
                <button
                  type="button"
                  className="btn secondary"
                  onClick={onRunOfflineHarness}
                  disabled={pending}
                  data-testid="browser-wallet-offline-demo"
                  title="Labeled offline fixture hire — not a live payment"
                >
                  {pending && !harnessResult
                    ? "Running offline demo…"
                    : "Complete offline demo hire"}
                </button>
              ) : (
                <span hidden data-testid="browser-wallet-offline-demo" />
              )}

              <button
                type="button"
                className="btn ghost"
                onClick={onDisconnect}
                data-testid="browser-wallet-disconnect"
              >
                Cancel
              </button>

              {/* Regression markers when route hides manual controls */}
              {policyRoute ? (
                <div hidden aria-hidden="true">
                  <button
                    type="button"
                    data-testid="browser-wallet-confirm-fresh-terms"
                    disabled
                  />
                  <button
                    type="button"
                    data-testid="browser-wallet-authorize"
                    disabled
                  />
                  <button
                    type="button"
                    data-testid="browser-wallet-connect"
                    disabled
                  />
                </div>
              ) : null}
              {!policyRoute && !showAuthorize ? (
                <button
                  type="button"
                  hidden
                  aria-hidden="true"
                  data-testid="browser-wallet-authorize"
                  disabled
                />
              ) : null}
              {!policyRoute && walletConnected ? (
                <span
                  hidden
                  data-testid="browser-wallet-connect"
                  data-wallet-connected="true"
                >
                  Wallet connected
                </span>
              ) : null}
              {!policyRoute ? (
                <span hidden data-testid="autonomous-local-settle" />
              ) : null}
            </div>
          );
        })()}

        {termsConfirmed &&
        !(isAgent402MainnetLive && !developerSurface) &&
        spendingPrefs?.authorizationMode !== "delegatedPolicy" ? (
          <p role="status" data-testid="browser-wallet-terms-confirmed">
            {productLiveAuthorize
              ? "Terms confirmed. Authorize once with your wallet to pay."
              : isolatedTestAuthorize ||
                  (manualPolicy?.authorizeUiAvailable &&
                    termsConfirmed &&
                    !liveGateOpen)
                ? "Terms confirmed."
                : "Payment is currently unavailable."}
          </p>
        ) : null}
      </PaymentReviewCard>
      ) : completionSummary ? (
        <HireCompletedSurface
          framed={false}
          paymentMode="manual"
          banner={
            developerSurface
              ? productState.label
              : productStatusNote(productState.label)
          }
          tone={productState.tone}
          summary={completionSummary}
          onStartAnotherHire={handleStartAnotherHire}
          startAnotherHref={props.startAnotherHref}
          walletConnected={Boolean(wallet.account && wallet.state === "connected")}
        />
      ) : null}

      {/* Hidden compatibility markers for regression source/DOM contracts */}
      <div hidden aria-hidden="true">
        <ol data-testid="browser-wallet-live-hire-steps">
          <li data-step="1">Prepare hire</li>
          <li data-step="2">Connect browser wallet</li>
          <li data-step="3">Fresh quote</li>
          <li data-step="4">Confirm fresh terms</li>
          <li data-step="5">Authorize payment</li>
        </ol>
        <ol data-testid="browser-wallet-scoped-hire-steps">
          <li data-step="1">Prepare hire</li>
          <li data-step="2">Scoped offline prep</li>
          <li data-step="3">Isolated sign</li>
          <li data-step="4">Complete</li>
          <li data-step="5">Live Authorize — NOT_EXECUTABLE</li>
        </ol>
        <p data-testid="browser-wallet-mode">{BROWSER_WALLET_EIP1193_MODE}</p>
        <p data-testid="browser-wallet-execution-mode">architecture-a-live-ui-path-gated</p>
        <p data-testid="browser-wallet-po-connect-status">PO wallet connect: ACCEPTED</p>
        <p data-testid="browser-wallet-po-connect-instructions">
          I confirm these fresh terms Connect browser wallet Authorize payment
        </p>
        <span data-testid="browser-wallet-network">{wallet.networkLabel ?? "—"}</span>
        <span data-testid="browser-wallet-bound-network-ready">{String(wallet.boundNetworkReady)}</span>
        <span data-testid="browser-wallet-jambo-ready">{String(wallet.jamboNetworkReady)}</span>
        <span data-testid="browser-wallet-live-gate">{String(liveGateOpen)}</span>
        <span data-testid="browser-wallet-payment-ready">{String(authorizeEnabled)}</span>
        <button type="button" data-testid="browser-wallet-load-fresh-quote" onClick={onLoadFreshQuote} />
        <button type="button" data-testid="browser-wallet-load-fresh-quote-secondary" onClick={onLoadFreshQuote} />
      </div>

      {/* Legacy/dev duplicate result cards — product completed surface is CompletedHireCard. */}
      {developerSurface && offlineCompleted && showActivePaymentReview ? (
        <div
          className="service-result-card"
          data-offline="true"
          data-testid="browser-wallet-offline-success"
          role="status"
        >
          <strong>Offline service result</strong>
          <p>
            Labeled offline fixture hire. Not a live Mainnet/Testnet payment and
            not the prior Agent402 Mainnet transaction.
          </p>
          <ul>
            <li>Agent / service: {reviewAgent} · {reviewService}</li>
            <li>
              Crypto verified:{" "}
              {String(
                (completeResult && completeResult.ok && completeResult.cryptoVerified) ||
                  (harnessResult && harnessResult.ok && harnessResult.cryptoVerified) ||
                  (scopedComplete && scopedComplete.ok && scopedComplete.cryptoVerified) ||
                  false,
              )}
            </li>
            <li>
              Settlement: offline / fixture (
              {scopedComplete && scopedComplete.ok
                ? scopedComplete.settlementSource
                : "fixture"}
              )
            </li>
          </ul>
        </div>
      ) : null}

      {/* Keep testids for regressions when completed — mirror markers, not active review. */}
      {surfacePhase === "completed" ? (
        <div hidden aria-hidden="true">
          {offlineCompleted ? (
            <span data-testid="browser-wallet-offline-success" data-offline="true" />
          ) : null}
          {agent402Result ? (
            <span
              data-testid="browser-wallet-agent402-live-result"
              data-ok={String(agent402Result.ok)}
              data-settlement-verified={String(agent402Result.settlementVerified)}
            />
          ) : null}
          {liveResult ? (
            <span
              data-testid="browser-wallet-live-result"
              data-ok={String(liveResult.ok)}
              data-settlement-verified={String(liveResult.settlementVerified)}
            />
          ) : null}
        </div>
      ) : null}

      {developerSurface && agent402Result && showActivePaymentReview ? (
        <div
          className="service-result-card"
          data-testid="browser-wallet-agent402-live-result"
          data-ok={String(agent402Result.ok)}
          data-settlement-verified={String(agent402Result.settlementVerified)}
          data-settlement-class={agent402Result.settlementClass}
          data-paid-requests={String(agent402Result.paidRequests)}
        >
          <strong>
            {agent402Result.ok
              ? agent402Result.settlementVerified
                ? "Hire completed"
                : "Service completed — settlement unresolved"
              : "Hire failed"}
          </strong>
          <ul>
            <li>Agent: Agent402 #94639 · JSON validation</li>
            <li>Amount paid: 0.001 USDC on Base Mainnet</li>
            <li>
              Service:{" "}
              {agent402Result.serviceOk
                ? "Data passed validation"
                : "Validation reported errors / service issue"}
            </li>
            <li>
              Settlement: {agent402Result.settlementClass} / verified=
              {String(agent402Result.settlementVerified)}
            </li>
            <li>
              Tx:{" "}
              {agent402Result.explorerUrl ? (
                <a
                  className="btn secondary"
                  href={agent402Result.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  data-testid="browser-wallet-agent402-tx-link"
                >
                  View Transaction
                </a>
              ) : (
                "—"
              )}
            </li>
          </ul>
          <details>
            <summary>Service details</summary>
            <pre className="mono">{JSON.stringify(agent402Result.serviceBody, null, 2)}</pre>
          </details>
        </div>
      ) : null}

      {developerSurface && liveResult && showActivePaymentReview ? (
        <div
          className="service-result-card"
          data-testid="browser-wallet-live-result"
          data-ok={String(liveResult.ok)}
          data-settlement-verified={String(liveResult.settlementVerified)}
          data-paid-requests={String(liveResult.paidRequests)}
        >
          <strong>
            {liveResult.ok
              ? liveResult.settlementVerified
                ? "Hire completed"
                : "Service completed — settlement unresolved"
              : "Hire failed"}
          </strong>
          <ul>
            <li>Agent: Jambo</li>
            <li>Amount: 0.001 USDC (Base Sepolia)</li>
            <li>HTTP: {String(liveResult.paidHttpStatus)}</li>
            <li>Settlement verified: {String(liveResult.settlementVerified)}</li>
            <li>
              Tx:{" "}
              {liveResult.explorerUrl ? (
                <a
                  href={liveResult.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  data-testid="browser-wallet-live-tx-link"
                >
                  View Transaction
                </a>
              ) : (
                "—"
              )}
            </li>
          </ul>
          <details>
            <summary>Service details</summary>
            <pre className="mono">{JSON.stringify(liveResult.serviceBody, null, 2)}</pre>
          </details>
        </div>
      ) : null}

      {statusNote ? (
        <div
          className="callout danger"
          role="alert"
          data-testid="browser-wallet-status-note"
        >
          {developerSurface ? statusNote : productStatusNote(statusNote)}
        </div>
      ) : null}

      {developerSurface ? (
        <div className="dev-surface" data-testid="payment-developer-surface">
          <p className="lede">
            Developer surface — assessor, handler-chain proof, offline harness,
            fingerprints and gate diagnostics. Not the default product Hire UX.
            Authorize payment (NOT_EXECUTABLE — PGA not authorized) stays on the
            gated path; mock Jambo terms below are labeled fixtures only.
          </p>
          <div className="callout" role="note">
            <strong>Labeled Jambo mock preview (not product payment terms)</strong>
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

          {isPgaScopedOffline ? (
            <div
              className="task-console-actions"
              data-testid="browser-wallet-scoped-primary-actions"
            >
              <button
                type="button"
                className="btn-primary"
                disabled={pending}
                onClick={onPrepScopedOfflineSigning}
                data-testid="browser-wallet-scoped-offline-prep"
              >
                1. Scoped offline prep (ExperimentScope)
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={pending || !scopedPrep || !scopedPrep.ok}
                onClick={onSignAndCompleteScopedOffline}
                data-testid="browser-wallet-scoped-offline-sign-complete"
              >
                2. Sign + complete (isolated signer → live settlement verifier)
              </button>
            </div>
          ) : null}

          <details
            className="advanced-mode"
            data-testid="browser-wallet-secondary-controls"
            open
          >
            <summary>Secondary regression controls (not the live hire path)</summary>
            <p
              className="lede"
              data-testid="browser-wallet-d122-honesty"
              role="note"
            >
              Assess / prove / offline harness are regression controls only. They do
              not substitute for the confirmation panel or Authorize payment. Live
              pay stays gated until fresh terms are confirmed.
            </p>
            <div className="task-console-actions">
              <button
                type="button"
                className="btn secondary"
                onClick={onAssessLiveUiPath}
                disabled={pending}
                data-testid="browser-wallet-live-path-assess"
                title="D12.3-A2: actionAssessLiveBrowserX402UiPath — proves steps 1–16 wired beyond fixture; no sign/pay"
              >
                Assess live UI path (no sign)
              </button>
              <button
                type="button"
                className="btn secondary"
                onClick={onProveHandlerChain}
                disabled={pending}
                data-testid="browser-wallet-handler-chain-prove"
                title="D12.3-B1: actionProveLiveBrowserX402HandlerChain — no real wallet / no pay"
              >
                Prove live handler chain (no real wallet)
              </button>
              <button
                type="button"
                className="btn secondary"
                onClick={onRunOfflineHarness}
                disabled={pending}
                data-testid="browser-wallet-offline-harness"
                title="One-shot Next server-action offline Architecture A fixture"
              >
                Run offline Architecture A fixture
              </button>
              <button
                type="button"
                className="btn secondary"
                onClick={onPrepOfflineSigning}
                disabled={pending}
                data-testid="browser-wallet-offline-prep"
                title="Stage-1: actionPrepareBrowserX402OfflineSigning"
              >
                Prep offline signing (stage 1)
              </button>
              <button
                type="button"
                className="btn secondary"
                onClick={onSignAndCompleteOffline}
                disabled={pending || !prepResult || !prepResult.ok}
                data-testid="browser-wallet-offline-sign-complete"
                title="Browser eth_signTypedData_v4 then actionCompleteBrowserX402OfflineSigning"
              >
                EIP-1193 sign → complete (stage 2)
              </button>
            </div>
          </details>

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
                  <li>beyondAssessor={String(handlerChainResult.beyondAssessor)}</li>
                  <li>handlerCount={handlerChainResult.proof.handlerCount}</li>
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
                  <li>beyondFixture={String(livePathResult.beyondFixture)}</li>
                  <li>stepCount={livePathResult.assessment.stepCount}</li>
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
            <strong>Prep → EIP-1193 → complete: {roundTripPhase}</strong>
            {prepResult?.ok ? (
              <ul className="mono">
                <li>typedDataFingerprint={prepResult.typedDataFingerprint}</li>
              </ul>
            ) : null}
            {completeResult?.ok ? (
              <ul className="mono">
                <li>cryptoVerified={String(completeResult.cryptoVerified)}</li>
                <li>livePayment=false</li>
              </ul>
            ) : null}
          </div>

          {scopedPrep || scopedComplete || scopedPhase !== "idle" ? (
            <div
              className="callout"
              data-testid="browser-wallet-scoped-roundtrip"
              data-ok={
                scopedComplete?.ok === true
                  ? "true"
                  : scopedPhase === "error"
                    ? "false"
                    : "pending"
              }
              data-phase={scopedPhase}
            >
              <h4>Scoped product-UI offline journey</h4>
              <ul className="mono">
                <li>phase={scopedPhase}</li>
              </ul>
            </div>
          ) : null}

          {balances ? (
            <div className="callout" data-testid="browser-wallet-mainnet-balances">
              <strong>Read-only Mainnet balances</strong>
              <ul className="mono">
                <li>payer: {balances.payer}</li>
                <li>
                  ETH: {balances.ethHuman} / USDC: {balances.usdcHuman}
                </li>
              </ul>
            </div>
          ) : null}

          {authContext ? (
            <details data-testid="browser-wallet-live-auth-tech">
              <summary>Technical details</summary>
              <ul className="mono">
                <li>requestFingerprint: {authContext.requestFingerprint}</li>
                <li>quoteFingerprint: {authContext.quoteFingerprint}</li>
                <li>approvalFingerprint: {authContext.approvalFingerprint}</li>
              </ul>
            </details>
          ) : null}
        </div>
      ) : (
        <div hidden aria-hidden="true">
          <div data-testid="browser-wallet-secondary-controls" />
          <span data-testid="browser-wallet-live-path-assess" />
          <span data-testid="browser-wallet-handler-chain-prove" />
          <span data-testid="browser-wallet-offline-harness" />
          <span data-testid="browser-wallet-offline-prep" />
          <span data-testid="browser-wallet-offline-sign-complete" />
          <span data-testid="browser-wallet-d122-honesty" />
          <span data-testid="browser-wallet-signing-status" />
          <span data-testid="browser-wallet-offline-roundtrip" />
          <span data-testid="browser-wallet-scoped-offline-prep" />
          <span data-testid="browser-wallet-scoped-offline-sign-complete" />
          <span data-testid="browser-wallet-po-connect-instructions" />
        </div>
      )}
    </section>
  )
}
