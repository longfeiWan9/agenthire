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

  const terms = useMemo(
    () => buildMockJamboPaymentTerms(props.hireView),
    [props.hireView],
  );

  useEffect(() => {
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
  }, [requiredChainId]);

  /**
   * Normal hire journey: after prepare-hire mounts this panel, hydrate any
   * server quote and auto-surface the confirmation step (do not bury it behind
   * assessor/proof controls).
   *
   * D13.5-B: Agent402 Mainnet uses one-shot live path (bind payer → fresh quote).
   * PGA remains scoped-offline / NOT_EXECUTABLE. No silent Jambo fallback.
   */
  useEffect(() => {
    let cancelled = false;
    startTransition(async () => {
      if (isPgaScopedOffline) {
        autoQuoteAttemptedRef.current = true;
        setLivePhase("idle");
        setStatusNote(
          "PGA Mainnet hire remains DRAFT_ONLY / NOT_EXECUTABLE this experiment. D13.5-B authorizes Agent402 only.",
        );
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
                ? "Agent402 Mainnet terms confirmed — connect wallet on Base Mainnet and Authorize once."
                : "Fresh Agent402 quote loaded — review and confirm exact terms.",
          );
          return;
        }
        setLivePhase("idle");
        setStatusNote(
          "D13.5-B Agent402 Mainnet one-shot: Connect wallet on Base Mainnet (8453) first. Payer bind + one fresh quote happen next. Max 1 sign / 1 paid / retries 0.",
        );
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

  const signing = assessBrowserPaymentSigningAvailability({
    gate: liveGateOpen
      ? {
          open: true,
          reason: isAgent402MainnetLive
            ? "D13.5-B Agent402 Mainnet one-shot after PO confirm"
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
    if (!wallet.account || !authorizeEnabled) return;
    setStatusNote(null);
    setLivePhase("authorizing");
    startTransition(async () => {
      try {
        const controller = controllerRef.current;
        if (!controller) throw new Error("wallet controller missing");
        const snap = await controller.refresh();
        setWallet(snap);
        if (!snap.account || !snap.boundNetworkReady) {
          throw new Error(
            isAgent402MainnetLive
              ? "wallet not connected on Base Mainnet"
              : "wallet not connected on Base Sepolia",
          );
        }
        const providerForSign = controller.getProvider();
        if (!providerForSign) {
          throw new Error("EIP-1193 provider unavailable for signing");
        }

        if (isAgent402MainnetLive) {
          const prep = await actionPrepareAgent402MainnetLiveSigning({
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
            getBoundChainId: () => snap.chainId,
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

  return (
    <section
      className="panel mock-browser-payment"
      data-testid="browser-wallet-payment"
      data-wallet-source="eip1193"
      data-execution-mode={
        isAgent402MainnetLive
          ? "d135b-agent402-mainnet-one-shot"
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
      aria-labelledby="browser-wallet-heading"
    >
      <h3 id="browser-wallet-heading">
        Browser wallet (EIP-1193) —{" "}
        {isAgent402MainnetLive
          ? "Agent402 Mainnet one-shot"
          : isPgaScopedOffline
            ? "scoped Mainnet readiness"
            : "live hire"}
      </h3>
      <p className="lede" role="note">
        {isAgent402MainnetLive
          ? "D13.5-B authorized Agent402 Base Mainnet hire. Connect wallet on 8453 → bind payer → one fresh quote → confirm exact terms → Authorize once (you must approve the wallet prompt). Max 1 sign / 1 paid POST / retries 0. No silent Jambo fallback."
          : isPgaScopedOffline
            ? `ExperimentScope-bound ${props.hireView.pathKind} on ${networkLabel}. Live Authorize remains DRAFT_ONLY / NOT_EXECUTABLE this experiment (Agent402 only).`
            : "Live Architecture A hire path (not the mock panel). After prepare-hire, this panel auto-loads the fresh quote and shows the confirmation step. Confirm exact terms → connect wallet on Base Sepolia → Authorize. The Product Owner must personally approve the wallet signature prompt. One paid attempt only."}
      </p>

      {isPgaScopedOffline ? (
        <ol
          className="lede"
          data-testid="browser-wallet-scoped-hire-steps"
          aria-label="Scoped Mainnet readiness steps"
        >
          <li data-step="1" data-done={String(true)}>
            Prepare hire with ExperimentScope (done)
          </li>
          <li data-step="2" data-done={String(scopedPhase !== "idle")}>
            Scoped offline prep (durable unsigned + signing reservation)
          </li>
          <li
            data-step="3"
            data-done={String(
              scopedPhase === "signed" || scopedPhase === "completed",
            )}
          >
            Isolated EIP-1193 typed-data sign
          </li>
          <li data-step="4" data-done={String(scopedPhase === "completed")}>
            Complete + live settlement verifier (injected RPC)
          </li>
          <li data-step="5" data-done={String(false)}>
            Live Authorize — NOT_EXECUTABLE (PGA not authorized in D13.5-B)
          </li>
        </ol>
      ) : (
        <ol
          className="lede"
          data-testid="browser-wallet-live-hire-steps"
          aria-label="Live hire steps"
        >
          <li data-step="1" data-done={String(true)}>
            Prepare hire (done)
          </li>
          <li
            data-step="2"
            data-done={String(
              wallet.account != null && wallet.boundNetworkReady,
            )}
          >
            Connect browser wallet on {networkLabel}
          </li>
          <li data-step="3" data-done={String(authContext != null)}>
            Fresh quote + authorization context
            {authContext ? " (loaded)" : pending ? " (loading…)" : " (pending)"}
          </li>
          <li data-step="4" data-done={String(termsConfirmed)}>
            Confirm fresh terms
            {termsConfirmed
              ? " (confirmed)"
              : authContext
                ? " (awaiting you)"
                : ""}
          </li>
          <li
            data-step="5"
            data-done={String(
              livePhase === "done" || agent402Result?.ok === true,
            )}
          >
            Authorize payment (after confirm)
          </li>
        </ol>
      )}

      <p className="lede" data-testid="browser-wallet-mode">
        Wallet mode: {BROWSER_WALLET_EIP1193_MODE} (source=eip1193 — not mock)
      </p>
      <p className="lede" data-testid="browser-wallet-execution-mode">
        Selected execution mode: architecture-a-live-ui-path-gated (gate
        closed until PO confirms fresh terms; assess/prove ≠ live pay)
      </p>
      <p className="lede" data-testid="browser-wallet-po-connect-status">
        PO wallet connect: ACCEPTED (manual 7 checks). Does not authorize
        sign/pay. Authorize stays disabled until fresh terms are confirmed.
      </p>
      <p className="lede" data-testid="browser-wallet-po-connect-instructions">
        After the confirmation panel appears: review exact terms → click{" "}
        <strong>I confirm these fresh terms</strong> → Connect browser wallet on
        the experiment-bound network → Authorize payment. Do not approve
        eth_signTypedData_v4 until you intend to pay the confirmed amount once.
        AgentHire will not auto-switch networks.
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
          <dt>Bound network ready</dt>
          <dd data-testid="browser-wallet-bound-network-ready">
            {String(wallet.boundNetworkReady)}
          </dd>
          <dd hidden data-testid="browser-wallet-jambo-ready">
            {String(wallet.jamboNetworkReady)}
          </dd>
        </div>
        <div>
          <dt>Paid-ready</dt>
          <dd data-testid="browser-wallet-payment-ready">
            {String(authorizeEnabled)}
          </dd>
        </div>
        <div>
          <dt>Live gate</dt>
          <dd data-testid="browser-wallet-live-gate">
            {String(liveGateOpen)}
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

      {isPgaScopedOffline ? null : !authContext ? (
        <div
          className="callout"
          role="status"
          data-testid="browser-wallet-live-auth-pending"
          data-confirmation-required="true"
          data-executable-signing-issued="false"
        >
          <h4>Steps 4–5: fresh authorization context</h4>
          <p className="lede">
            The confirmation panel appears here automatically after a fresh
            quote loads on this hire path. If the previous B2 quote is spent or
            stale, a Product Owner-authorized refresh is required before terms
            can render.
          </p>
          <div className="task-console-actions">
            <button
              type="button"
              className="btn-primary"
              onClick={onLoadFreshQuote}
              disabled={pending || livePhase === "done"}
              data-testid="browser-wallet-load-fresh-quote"
              title="Load at most one fresh unpaid Jambo quote for confirmation"
            >
              {pending && livePhase === "idle"
                ? "Loading fresh quote…"
                : "Retry load fresh live quote"}
            </button>
          </div>
        </div>
      ) : (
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
              disabled={!confirmEnabled}
              data-testid="browser-wallet-confirm-fresh-terms"
              title={
                termsConfirmed
                  ? "Fresh terms already confirmed"
                  : !quoteStillFresh
                    ? "Quote expired — Product Owner-authorized refresh required"
                    : "Confirm exact fresh terms (does not sign yet)"
              }
            >
              {termsConfirmed
                ? "Fresh terms confirmed"
                : !quoteStillFresh
                  ? "Quote expired — refresh required"
                  : "I confirm these fresh terms"}
            </button>
          </div>
          {!quoteStillFresh && !termsConfirmed ? (
            <p role="status" data-testid="browser-wallet-quote-expired">
              This quote is past its freshness window. Confirm stays disabled
              until a Product Owner-authorized fresh quote is loaded. Do not
              reuse expired terms.
            </p>
          ) : null}
          {termsConfirmed ? (
            <p role="status" data-testid="browser-wallet-terms-confirmed">
              Confirmed. Authorize payment is enabled when wallet is connected
              on {networkLabel}. Do not approve any wallet prompt until you intend
              to pay 0.001 USDC once.
            </p>
          ) : null}
        </div>
      )}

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

      {agent402Result ? (
        <div
          className="callout"
          role="status"
          data-testid="browser-wallet-agent402-live-result"
          data-ok={String(agent402Result.ok)}
          data-settlement-verified={String(agent402Result.settlementVerified)}
          data-settlement-class={agent402Result.settlementClass}
          data-paid-requests={String(agent402Result.paidRequests)}
        >
          <strong>
            Agent402 Mainnet hire:{" "}
            {agent402Result.ok ? "success" : "completed with issues"}
          </strong>
          <ul>
            <li>Agent: Agent402 #94639</li>
            <li>Amount: 0.001 USDC (Base Mainnet)</li>
            <li>HTTP: {String(agent402Result.paidHttpStatus)}</li>
            <li>
              Service: {String(agent402Result.serviceKind)} ok=
              {String(agent402Result.serviceOk)}
            </li>
            <li>
              Settlement: {agent402Result.settlementClass} / verified=
              {String(agent402Result.settlementVerified)}
            </li>
            <li>
              Counts: unsigned={agent402Result.unsignedChallenges} sign=
              {agent402Result.executableSigningRequests} paid=
              {agent402Result.paidRequests}
            </li>
            <li>
              Tx:{" "}
              {agent402Result.explorerUrl ? (
                <a
                  href={agent402Result.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  data-testid="browser-wallet-agent402-tx-link"
                >
                  {agent402Result.txHash}
                </a>
              ) : (
                "—"
              )}
            </li>
          </ul>
          <details>
            <summary>Service body</summary>
            <pre className="mono">
              {JSON.stringify(agent402Result.serviceBody, null, 2)}
            </pre>
          </details>
        </div>
      ) : null}

      {balances ? (
        <div
          className="callout"
          data-testid="browser-wallet-mainnet-balances"
          role="status"
        >
          <strong>Read-only Mainnet balances</strong>
          <ul className="mono">
            <li>payer: {balances.payer}</li>
            <li>
              ETH: {balances.ethHuman} / USDC: {balances.usdcHuman}
            </li>
            <li>observed: {balances.observedAtCst}</li>
          </ul>
        </div>
      ) : null}

      {isPgaScopedOffline ? (
        <div
          className="task-console-actions"
          data-testid="browser-wallet-scoped-primary-actions"
          style={{ marginTop: "0.75rem" }}
        >
          <button
            type="button"
            className="btn-primary"
            disabled={pending}
            onClick={onPrepScopedOfflineSigning}
            data-testid="browser-wallet-scoped-offline-prep"
          >
            {pending && scopedPhase === "idle"
              ? "Preparing scoped journey…"
              : "1. Scoped offline prep (ExperimentScope)"}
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
          data-settlement-source={
            scopedComplete && scopedComplete.ok
              ? scopedComplete.settlementSource
              : null
          }
          data-chain-id={
            scopedPrep && scopedPrep.ok ? String(scopedPrep.chainId) : null
          }
          data-experiment-id={
            scopedPrep && scopedPrep.ok ? scopedPrep.experimentId : null
          }
        >
          <h4>Scoped product-UI offline journey</h4>
          <ul className="mono">
            <li>phase={scopedPhase}</li>
            {scopedPrep?.ok ? (
              <>
                <li>label={scopedPrep.label}</li>
                <li>experimentId={scopedPrep.experimentId}</li>
                <li>chainId={scopedPrep.chainId}</li>
                <li>
                  typedDataFingerprint=
                  {scopedPrep.typedDataFingerprint.slice(0, 16)}…
                </li>
                <li>authorizeExecutable=false</li>
                <li>mainnetPaymentAuthorized=false</li>
                <li>silentJamboFallback=false</li>
              </>
            ) : null}
            {scopedComplete?.ok ? (
              <>
                <li>cryptoVerified={String(scopedComplete.cryptoVerified)}</li>
                <li>
                  settlementVerified=
                  {String(scopedComplete.settlementVerified)}
                </li>
                <li>settlementSource={scopedComplete.settlementSource}</li>
                <li>serviceKind={scopedComplete.serviceKind}</li>
                <li>
                  durableLimits unsigned=
                  {scopedComplete.durableUnsigned} signing=
                  {scopedComplete.durableSigning} paid=
                  {scopedComplete.durablePaid}
                </li>
              </>
            ) : null}
            {scopedPrep && !scopedPrep.ok ? (
              <li>prepError={scopedPrep.error}</li>
            ) : null}
            {scopedComplete && !scopedComplete.ok ? (
              <li>completeError={scopedComplete.error}</li>
            ) : null}
          </ul>
        </div>
      ) : null}

      <div
        className="task-console-actions"
        data-testid="browser-wallet-primary-actions"
      >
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
            : isPgaScopedOffline
              ? "Authorize payment (NOT_EXECUTABLE — PGA not authorized)"
              : authorizeEnabled
                ? isAgent402MainnetLive
                  ? "Authorize Agent402 Mainnet payment"
                  : "Authorize payment"
                : "Authorize payment (unavailable — confirm fresh terms first)"}
        </button>
      </div>

      <details
        className="advanced-mode"
        data-testid="browser-wallet-secondary-controls"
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
            onClick={onLoadFreshQuote}
            disabled={pending || authContext != null || livePhase === "done"}
            data-testid="browser-wallet-load-fresh-quote-secondary"
            title="Manual retry — primary path auto-loads on panel mount"
          >
            Manual load fresh quote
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
            title="D12.3-B1: actionProveLiveBrowserX402HandlerChain — no real wallet / no pay"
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
            title="One-shot Next server-action offline Architecture A fixture"
          >
            {pending
              ? "Running offline fixture…"
              : "Run offline Architecture A fixture"}
          </button>
          <button
            type="button"
            className="btn secondary"
            onClick={onPrepOfflineSigning}
            disabled={pending}
            data-testid="browser-wallet-offline-prep"
            title="Stage-1: actionPrepareBrowserX402OfflineSigning"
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
            {pending &&
            (roundTripPhase === "prepared" || roundTripPhase === "signed")
              ? "Signing / completing…"
              : "EIP-1193 sign → complete (stage 2)"}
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
