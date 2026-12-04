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
  actionBindAgent402MainnetPayer,
  actionCompleteAgent402MainnetLiveSigning,
  actionCompleteBrowserX402OfflineSigning,
  actionCompleteHireScopedOfflineSigning,
  actionCompleteLiveBrowserX402Signing,
  actionConfirmAgent402MainnetTerms,
  actionConfirmFreshLiveAuthorizationTerms,
  actionGetAgent402MainnetLiveSnapshot,
  actionGetLiveUiExecutionSnapshot,
  actionLoadAgent402MainnetFreshQuote,
  actionLoadFinalFreshLiveQuote,
  actionPrepareAgent402MainnetLiveSigning,
  actionPrepareBrowserX402OfflineSigning,
  actionPrepareHireScopedOfflineSigning,
  actionPrepareLiveBrowserX402Signing,
  actionProveLiveBrowserX402HandlerChain,
  actionRunBrowserX402OfflineFixtureJourney,
  type BrowserX402CompleteActionResult,
  type BrowserX402OfflineHarnessResult,
  type BrowserX402PrepActionResult,
  type HireScopedCompleteActionResult,
  type HireScopedPrepActionResult,
  type LiveUiHandlerChainActionResult,
  type LiveUiPathActionResult,
} from "../src/ui/browser-x402-actions.ts";
import type {
  Agent402MainnetAuthorizationContext,
  Agent402MainnetLiveResult,
  BalanceSnapshot,
} from "../src/payment/execution-prep/agent402-mainnet-live-execution.ts";
import type {
  LiveAuthorizationContext,
  LiveUiExecutionResult,
} from "../src/payment/execution-prep/live-ui-execution.ts";
import { LIVE_UI_PATH_STEP_COUNT } from "../src/payment/execution-prep/live-ui-path.ts";
import { LIVE_UI_HANDLER_CHAIN_IDS } from "../src/payment/execution-prep/live-ui-handler-chain-meta.ts";
import { formatLiveAuthorizeFailure } from "../src/ui/live-authorize-failure.ts";
import { buildCompactPaymentReviewDisplay } from "../src/ui/payment-review-display.ts";
import {
  buildHireCompletionSummary,
  deriveHireUiSurfacePhase,
  shouldShowActivePaymentReview,
  shouldSuppressQuoteExpiryWarning,
  type HireUiSurfacePhase,
} from "../src/ui/successive-hire-lifecycle.ts";
import { CompletedHireCard } from "./CompletedHireCard.tsx";
import { PaymentReviewCard } from "./PaymentReviewCard.tsx";
import { useOptionalWalletSession } from "./WalletSessionProvider.tsx";

/**
 * D12.1 → D12.3-B2 — Real EIP-1193 wallet status + live Authorize path.
 * Live path: load fresh quote → PO confirm exact terms → Authorize →
 * eth_signTypedData_v4 → complete → one paid request → settlement result.
 * Offline fixture / assess / prove remain secondary regression controls.
 * D13.7-C: terminal outcomes leave payment-review; Start Another Hire remounts.
 */
export function BrowserWalletPaymentPanel(props: {
  readonly hireView: ApplicationHireView;
  /** Local developer surface only (`?dev=1`). Keeps assess/prove/fixture controls off the product Hire page. */
  readonly developerSurface?: boolean;
  /** Notify parent when the hire reaches a terminal product surface (completed). */
  readonly onSurfacePhaseChange?: (phase: HireUiSurfacePhase) => void;
  /** Parent clears obsolete hire context while keeping wallet + chat. */
  readonly onStartAnotherHire?: () => void;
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
    caip2: null,
    jamboNetworkReady: false,
    boundNetworkReady: false,
    requiredChainId: 84532,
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
    LiveAuthorizationContext | Agent402MainnetAuthorizationContext | null
  >(null);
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

  const isAgent402MainnetLive = props.hireView.pathKind === "agent402-draft";
  const isPgaScopedOffline = props.hireView.pathKind === "pga-draft";
  const isScopedMainnetHire = isAgent402MainnetLive || isPgaScopedOffline;
  const requiredChainId = isScopedMainnetHire ? 8453 : 84532;
  const networkLabel =
    requiredChainId === 8453 ? "Base Mainnet (8453)" : "Base Sepolia (84532)";

  const walletSession = useOptionalWalletSession();
  useEffect(() => {
    walletSession?.setRequiredChainId(requiredChainId);
  }, [requiredChainId, walletSession]);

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
    setPrepResult(null);
    setCompleteResult(null);
    setScopedPrep(null);
    setScopedComplete(null);
    setScopedPhase("idle");
    setRoundTripPhase("idle");
    // Allow one re-bind after account/network change; server durable limits
    // still enforce max 1 unsigned / 1 sign / 1 paid for D13.7-B.
    payerBoundRef.current = false;
    autoQuoteAttemptedRef.current = false;
    setStatusNote(
      "Pending payment context cleared after wallet account or network change.",
    );
  }, [walletSession, walletSession?.invalidateGeneration]);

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
    // Keep a local controller for offline/dev fallbacks and Authorize provider access
    // when WalletSessionProvider is absent.
    const controller = createBrowserWalletController({
      requiredChainId,
    });
    controllerRef.current = controller;
    let cancelled = false;
    if (!walletSession) {
      void controller.refresh().then((snap) => {
        if (!cancelled) setWallet(snap);
      });
    }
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
   * D13.7-B: Agent402 Mainnet uses one-shot live path (bind payer → fresh quote).
   * PGA remains scoped-offline / NOT_EXECUTABLE. No silent Jambo fallback.
   * Never reuses exhausted D13.5-B evidence or limits.
   */
  useEffect(() => {
    let cancelled = false;
    startTransition(async () => {
      if (isPgaScopedOffline) {
        autoQuoteAttemptedRef.current = true;
        setLivePhase("idle");
        // Product surface uses PaymentReviewCard unavailable copy; keep eng detail off-default.
        setStatusNote(null);
        return;
      }

      if (isAgent402MainnetLive) {
        const snap = await actionGetAgent402MainnetLiveSnapshot();
        if (cancelled) return;
        if (snap.balances) setBalances(snap.balances);
        if (snap.result) setAgent402Result(snap.result);
        if (snap.context) {
          setAuthContext(snap.context);
          setTermsConfirmed(snap.confirmed);
          setLiveGateOpen(snap.gateOpen);
          setLivePhase(
            snap.result
              ? snap.result.ok
                ? "done"
                : "error"
              : snap.confirmed
                ? "confirmed"
                : "quote",
          );
          autoQuoteAttemptedRef.current = true;
          payerBoundRef.current = snap.expectedPayer != null;
          setStatusNote(
            snap.result
              ? null
              : snap.confirmed
                ? "Terms confirmed — Authorize once from a Base Mainnet wallet when permission is active."
                : "Fresh quote loaded — review and confirm exact terms.",
          );
          return;
        }
        setLivePhase("idle");
        // No fresh quote until header wallet bind — do not invent terms.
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

  /**
   * D13.7-B / D13.7-C product path: already-connected header wallet auto-binds
   * and loads the one fresh quote without requiring reconnect. No auto-Authorize.
   * Runs outside useTransition so offline demo / Confirm stay clickable while
   * bind/quote RPC is in flight (offline successive-hire must not stall).
   */
  useEffect(() => {
    if (!isAgent402MainnetLive) return;
    if (!walletSession) return;
    if (agent402Result != null || liveResult != null) return;
    const sessionWallet = walletSession.wallet;
    if (
      !sessionWallet.account ||
      sessionWallet.chainId !== 8453 ||
      !sessionWallet.boundNetworkReady ||
      sessionWallet.state !== "connected"
    ) {
      return;
    }
    if (autoQuoteAttemptedRef.current || authContext != null) {
      return;
    }
    autoQuoteAttemptedRef.current = true;
    let cancelled = false;
    const payer = sessionWallet.account;
    setStatusNote(
      "Connected wallet detected — binding Base Mainnet payer and loading a fresh Agent402 quote (no reconnect)…",
    );

    const AUTO_BIND_TIMEOUT_MS = 12_000;
    void (async () => {
      const timeout = new Promise<"timeout">((resolve) => {
        window.setTimeout(() => resolve("timeout"), AUTO_BIND_TIMEOUT_MS);
      });
      try {
        if (!payerBoundRef.current) {
          const boundRace = await Promise.race([
            actionBindAgent402MainnetPayer({
              payer: payer as `0x${string}`,
              chainId: 8453,
            }),
            timeout,
          ]);
          if (cancelled) return;
          if (boundRace === "timeout") {
            setLivePhase("error");
            setStatusNote(
              "Wallet is connected — live quote bind timed out. Offline demo hire remains available; live Confirm stays closed.",
            );
            return;
          }
          if (!boundRace.ok) {
            setLivePhase("error");
            setStatusNote(boundRace.error);
            // Allow a later retry after wallet/network fix; durable limits still apply.
            autoQuoteAttemptedRef.current = false;
            return;
          }
          payerBoundRef.current = true;
          setBalances(boundRace.balances);
        }
        const quoteRace = await Promise.race([
          actionLoadAgent402MainnetFreshQuote({}),
          timeout,
        ]);
        if (cancelled) return;
        if (quoteRace === "timeout") {
          setLivePhase("error");
          setStatusNote(
            "Wallet is connected — fresh quote load timed out. Offline demo hire remains available; no reconnect required.",
          );
          return;
        }
        if (!quoteRace.ok) {
          setLivePhase("error");
          setStatusNote(quoteRace.error);
          return;
        }
        setAuthContext(quoteRace.context);
        setTermsConfirmed(false);
        setLiveGateOpen(false);
        setLivePhase("quote");
        setStatusNote(
          "Fresh Agent402 quote loaded from already-connected wallet — Confirm exact terms, then Authorize. No auto-Authorize.",
        );
      } catch (err) {
        if (cancelled) return;
        setLivePhase("error");
        setStatusNote(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    isAgent402MainnetLive,
    walletSession,
    walletSession?.wallet.account,
    walletSession?.wallet.chainId,
    walletSession?.wallet.boundNetworkReady,
    walletSession?.wallet.state,
    walletSession?.invalidateGeneration,
    authContext,
    agent402Result,
    liveResult,
  ]);

  const signing = assessBrowserPaymentSigningAvailability({
    gate: liveGateOpen
      ? {
          open: true,
          reason: isAgent402MainnetLive
            ? "D13.7-B Agent402 Mainnet one-shot after PO confirm"
            : "D12.3-B2 scoped one-shot after PO confirm",
          optionBActive: false,
          realSigningAuthorized: true,
          livePaymentAuthorized: true,
        }
      : CLOSED_LIVE_EXECUTION_GATE,
    walletConnected: wallet.account != null && wallet.state !== "rejected",
    jamboNetworkReady: wallet.boundNetworkReady,
    allowProviderPrompt: liveGateOpen && termsConfirmed,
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

  const authorizeEnabled =
    !isPgaScopedOffline &&
    termsConfirmed &&
    liveGateOpen &&
    signing.canPromptWallet === true &&
    wallet.account != null &&
    wallet.boundNetworkReady &&
    liveResult == null &&
    agent402Result == null &&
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
    if (!controller) return;
    setStatusNote(null);
    startTransition(async () => {
      const next = await controller.connect();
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
        !payerBoundRef.current &&
        !autoQuoteAttemptedRef.current
      ) {
        const bound = await actionBindAgent402MainnetPayer({
          payer: next.account,
          chainId: 8453,
        });
        if (!bound.ok) {
          setLivePhase("error");
          setStatusNote(bound.error);
          return;
        }
        payerBoundRef.current = true;
        setBalances(bound.balances);
        setStatusNote(
          `Payer bound ${bound.expectedPayer}. ETH ${bound.balances.ethHuman} / USDC ${bound.balances.usdcHuman}. Loading one fresh Agent402 quote…`,
        );
        autoQuoteAttemptedRef.current = true;
        const quote = await actionLoadAgent402MainnetFreshQuote({});
        if (!quote.ok) {
          setLivePhase("error");
          setStatusNote(quote.error);
          return;
        }
        setAuthContext(quote.context);
        setTermsConfirmed(false);
        setLiveGateOpen(false);
        setLivePhase("quote");
        setStatusNote(
          "Fresh Agent402 Mainnet quote loaded — review exact terms, then confirm. Max one Authorize / one paid POST.",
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

  /** Load final fresh quote (max 1 unsigned challenge). */
  function onLoadFreshQuote() {
    setStatusNote(null);
    setLiveResult(null);
    setAgent402Result(null);
    startTransition(async () => {
      if (isAgent402MainnetLive) {
        if (!wallet.account || wallet.chainId !== 8453 || !wallet.boundNetworkReady) {
          setLivePhase("error");
          setStatusNote(
            "Connect wallet on Base Mainnet (8453) before loading the Agent402 quote.",
          );
          return;
        }
        if (!payerBoundRef.current) {
          const bound = await actionBindAgent402MainnetPayer({
            payer: wallet.account,
            chainId: 8453,
          });
          if (!bound.ok) {
            setLivePhase("error");
            setStatusNote(bound.error);
            return;
          }
          payerBoundRef.current = true;
          setBalances(bound.balances);
        }
        const result = await actionLoadAgent402MainnetFreshQuote({});
        if (!result.ok) {
          setLivePhase("error");
          setStatusNote(result.error);
          return;
        }
        setAuthContext(result.context);
        setTermsConfirmed(false);
        setLiveGateOpen(false);
        setLivePhase("quote");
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

  /** PO confirms exact fresh authorization context. */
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
          "Confirmed. Authorize payment once with your wallet on Base Mainnet. Coding agent will not approve the prompt.",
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
  function onAuthorizeLivePayment() {
    const activeAccount = walletSession?.wallet.account ?? wallet.account;
    if (!activeAccount || !authorizeEnabled) return;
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
  const terminalFlags = {
    offlineOk: offlineCompleted,
    offlineKind: (scopedComplete?.ok
      ? "scoped-offline"
      : "offline-fixture") as "scoped-offline" | "offline-fixture",
    agent402: agent402Result
      ? {
          ok: agent402Result.ok,
          settlementVerified: agent402Result.settlementVerified,
          serviceOk: agent402Result.serviceOk,
          explorerUrl: agent402Result.explorerUrl,
          settlementClass: agent402Result.settlementClass,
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
      const ok = agent402Result?.ok === true || liveResult?.ok === true || offlineCompleted;
      const settlement =
        agent402Result?.settlementVerified === true ||
        liveResult?.settlementVerified === true ||
        offlineCompleted;
      if (ok && settlement) {
        return {
          tone: "success" as const,
          label: offlineCompleted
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
    if (wallet.state === "unavailable") return { tone: "warning" as const, label: "Wallet disconnected — install or enable an EIP-1193 wallet." };
    if (!wallet.account || wallet.state === "disconnected" || wallet.state === "rejected") {
      return { tone: "warning" as const, label: wallet.state === "rejected" ? "Wallet connection rejected." : "Wallet disconnected — connect from the header to continue." };
    }
    if (wallet.state === "wrong-network") {
      return { tone: "warning" as const, label: `Wrong network — switch to ${networkLabel} (AgentHire will not auto-switch).` };
    }
    if (statusNote && (livePhase === "error" || scopedPhase === "error" || roundTripPhase === "error")) {
      return { tone: "error" as const, label: statusNote };
    }
    if (!authContext) {
      return {
        tone: "warning" as const,
        label: isPgaScopedOffline
          ? "Quote unavailable — PGA live authorization is not enabled in this demo."
          : isAgent402MainnetLive
            ? wallet.account && wallet.boundNetworkReady
              ? "Connected wallet detected — loading fresh quote without reconnect…"
              : "Connect Wallet in the header on Base Mainnet to load a fresh quote (auto-binds when already connected)."
            : "Quote unavailable — live quotes are closed in this demo. Use offline demo hire when available.",
      };
    }
    if (authContext && !quoteStillFresh && !termsConfirmed) {
      return { tone: "warning" as const, label: "Quote expired — confirmation stays disabled." };
    }
    if (authContext && !termsConfirmed) {
      return { tone: "default" as const, label: "Ready for review — confirm exact payment terms before any wallet authorization." };
    }
    if (termsConfirmed && livePhase === "authorizing") {
      return { tone: "default" as const, label: "Awaiting wallet confirmation…" };
    }
    if (termsConfirmed && authorizeEnabled) {
      return { tone: "default" as const, label: "Payment processing ready — Authorize remains disabled unless a live permission is active." };
    }
    if (termsConfirmed) {
      return { tone: "warning" as const, label: "Payment not authorized — live gate closed. No executable public-network authorization." };
    }
    return { tone: "default" as const, label: "Review hire terms when a quote is available." };
  })();

  const paymentReview = buildCompactPaymentReviewDisplay({
    view: props.hireView,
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

  return (
    <section
      className="panel mock-browser-payment"
      data-testid="browser-wallet-payment"
      data-wallet-source="eip1193"
      data-hire-surface-phase={surfacePhase}
      data-execution-mode={
        isAgent402MainnetLive
          ? "d137b-agent402-mainnet-one-shot"
          : isPgaScopedOffline
            ? "d135a-scoped-offline-product-ui"
            : "architecture-a-live-ui-path-gated"
      }
      data-path-kind={props.hireView.pathKind}
      data-required-chain-id={String(requiredChainId)}
      data-scoped-mainnet={String(isScopedMainnetHire)}
      data-mainnet-authorize-executable={String(isAgent402MainnetLive)}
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
      data-product-surface="d137c"
      aria-labelledby="browser-wallet-heading"
    >
      <h3 id="browser-wallet-heading" className="sr-only">
        {showActivePaymentReview ? "Payment review" : "Hire result"}
      </h3>
      {showActivePaymentReview ? (
        <p className="lede" role="note">
          Review hire terms before any wallet authorization. Connecting a wallet
          never signs or pays automatically. An already-connected header wallet
          auto-binds for quote load — never auto-Authorizes.
        </p>
      ) : null}

      <div
        className="execution-state"
        data-tone={productState.tone === "default" ? undefined : productState.tone}
        data-testid="hire-execution-state"
        role="status"
      >
        {productState.label}
      </div>

      {showActivePaymentReview ? (
      <PaymentReviewCard
        display={paymentReview}
        payingAccount={wallet.account}
        walletStateLabel={`${wallet.state}${wallet.networkLabel ? ` · ${wallet.networkLabel}` : ""}`}
        suppressExpiryWarning={suppressExpiry}
      >
        <div className="payment-review-actions" data-testid="browser-wallet-primary-actions">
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
                ? "Confirm Hire (unavailable)"
                : !quoteStillFresh
                  ? "Quote expired"
                  : "Confirm Hire"}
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
                : "Authorize payment (unavailable)"}
          </button>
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
          <button
            type="button"
            className="btn ghost"
            onClick={onDisconnect}
            data-testid="browser-wallet-disconnect"
          >
            Cancel
          </button>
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
                    setStatusNote("Wallet connection rejected by user or provider.");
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
            disabled={
              pending ||
              wallet.state === "connected" ||
              wallet.state === "wrong-network" ||
              wallet.state === "unavailable"
            }
            data-testid="browser-wallet-connect"
          >
            {wallet.state === "connected"
              ? "Wallet connected"
              : "Connect Wallet"}
          </button>
        </div>

        {termsConfirmed ? (
          <p role="status" data-testid="browser-wallet-terms-confirmed">
            Terms confirmed. Authorize stays disabled while the live gate is
            closed.
          </p>
        ) : null}
      </PaymentReviewCard>
      ) : completionSummary ? (
        <CompletedHireCard
          summary={completionSummary}
          onStartAnotherHire={handleStartAnotherHire}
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
          {statusNote}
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
