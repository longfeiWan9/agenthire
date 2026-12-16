/**
 * D12.2-B / D12.3-A1 / D12.3-A2 / D12.3-B1 — Next.js server actions for
 * Architecture A browser↔server boundary.
 *
 * Supports:
 * 1) One-shot offline fixture journey (legacy harness)
 * 2) Separate prep → browser EIP-1193 sign → complete round trip
 * 3) Live UI path readiness assessment (D12.3-A2 — gate stays closed)
 * 4) Live UI handler-chain proof beyond assessor (D12.3-B1 — gate stays closed)
 *
 * Offline fixture path uses isolated ephemeral test signer + injected
 * transport. Live UI assessor may pin a supplied unpaid envelope (beyond
 * fixture) but never signs or submits paid transport. Handler-chain proof
 * exercises real prep/complete/SDK/live-transport handlers without issuing
 * typed-data to a real wallet.
 *
 * Never opens CLOSED_LIVE_EXECUTION_GATE. Never accepts query-string live
 * overrides. Production cannot obtain executable live payment signatures
 * while the gate is closed.
 *
 * OFFLINE_FIXTURE + LIVE_UI_ASSESS + HANDLER_CHAIN_PROOF / GATE_CLOSED /
 * NO_LIVE_PAYMENT / NO_REAL_WALLET_SIGNING.
 */

"use server";

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress } from "viem";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  assessBrowserPaymentSigningAvailability,
  assessGuardedLiveBrowserBuyerReadiness,
  createIsolatedTestSigner,
  createProcessLocalBrowserSigningSessionStore,
  openDurableAuthConsumptionStore,
  prepareBrowserX402Signing,
  completeBrowserX402Signing,
  rejectUntrustedBrowserX402ClientFlags,
  resetAttemptLedgerForTests,
  openAttemptLedger,
  runBrowserX402OfflineJourney,
  submitBrowserX402OfflineTransport,
  verifySettlementFixture,
  assessLiveUiPath,
  proveLiveUiHandlerChain,
  loadFinalFreshLiveQuote,
  confirmFreshLiveAuthorizationTerms,
  prepareLiveBrowserUiSigning,
  completeLiveBrowserUiSigning,
  getLiveUiExecutionSnapshot,
  closeLiveUiExecutionPermission,
  type BrowserSigningSessionRecord,
  type PreparedBrowserX402Signing,
  type CompletedBrowserX402Signing,
  type TypedDataSignRequest,
  type LiveUiPathAssessment,
  type LiveUiHandlerChainProof,
  type LiveAuthorizationContext,
  type LiveUiExecutionResult,
  prepareHireScopedOfflineSigning,
  completeHireScopedOfflineSigning,
  runHireScopedOfflineHandlerChain,
  resolveExperimentScopeForHirePath,
  HIRE_SCOPED_HANDLER_CHAIN_MODE,
  type ExperimentScope,
  type HireScopedProviderLabel,
  bindAgent402MainnetPayer,
  loadAgent402MainnetFreshQuote,
  confirmAgent402MainnetTerms,
  prepareAgent402MainnetLiveSigning,
  completeAgent402MainnetLiveSigning,
  getAgent402MainnetLiveSnapshot,
  closeAgent402MainnetLivePermission,
  type Agent402MainnetAuthorizationContext,
  type Agent402MainnetLiveResult,
  type BalanceSnapshot,
  acquireSelfServiceUnpaidQuote,
  getSelfServiceUnpaidQuoteSnapshot,
  getSelfServiceUnpaidQuoteEnvelope,
  invalidateSelfServiceUnpaidQuote,
  markSelfServiceUnpaidQuoteConsumed,
  resolveUnpaidQuotePolicy,
  resolveManualPaymentPolicy,
  createD141cAcceptancePolicyProposal,
  createPerHireManualAuthorization,
  getPerHireManualAuthorization,
  invalidatePerHireManualAuthorization,
  runControlledSelfServiceOrchestration,
  prepareSelfServiceLiveSigning,
  completeSelfServiceLiveSigning,
  createControlledWalletDouble,
  activateD141cAcceptance,
  closeD141cAcceptance,
  readAcceptanceActivation,
  readAggregateBudget,
  type SelfServiceUnpaidQuoteContext,
  type SelfServiceQuoteBinding,
  type UnpaidQuotePolicy,
  type ManualPaymentPolicy,
  type PerHireManualAuthorization,
  type SelfServicePaidOrchestrationResult,
  type SelfServiceLivePrepResult,
  type D141cAcceptancePolicyProposal,
  type AcceptanceActivationRecord,
} from "../payment/execution-prep/index.ts";
import {
  assertLiveManualPaymentArmed,
  isSelfServiceProductMode,
} from "../payment/execution-prep/manual-payment-policy.ts";
import {
  pinExactEip3009Offer,
} from "../payment/x402-buyer/index.ts";
import type { PaymentRequiredEnvelope } from "../payment/x402-buyer/types.ts";
import { JAMBO_SEPOLIA_SMOKE_SCOPE } from "../payment/execution-prep/experimental-permission.ts";
import type {
  ApplicationHireView,
  ApplicationPathKind,
} from "../hiring/application-hire-types.ts";
import {
  getSharedPaymentEngine,
} from "../payment/autonomous/payment-engine.ts";
import {
  clearSpendingPreferences,
  readSpendingPreferences,
  writeSpendingPreferences,
  type SpendingPreferencesRecord,
} from "../payment/autonomous/spending-policy-store.ts";
import type {
  PaymentAuthorizationMode,
  SpendingPolicyView,
} from "../payment/autonomous/types.ts";
import {
  createLocalDemoPolicy,
  ensureLocalDemoRuntime,
  refreshLocalDemoPolicy,
  revokeLocalDemoPolicy,
  snapshotLocalDemoStack,
  updateLocalDemoBudget,
  type LocalDemoStackSnapshot,
} from "../payment/autonomous/local-demo-runtime.ts";
import {
  appendSpendingActivity,
  readSpendingActivity,
  type SpendingActivityRecord,
} from "../payment/autonomous/spending-activity-store.ts";
import {
  formatMockUsdcAtomic,
  humanizeSpendingError,
  parseHumanMockUsdc,
} from "../payment/autonomous/humanize.ts";
import {
  readManagedPermissionRegistry,
  writeManagedPermissionRegistry,
} from "../payment/autonomous/managed-permission-store.ts";
import { scopeFromLocalDemoPolicy } from "../payment/autonomous/managed-permission-registry.ts";
import { enrichLocalDemoPolicyView } from "../payment/autonomous/policy-view-model.ts";
import {
  buildPeriodicCreateReview,
  createPeriodicProductPermission,
  executeLabHireWithSelectedPeriodic,
  getOptionBGateState,
  listPeriodicProductPermissions,
  periodicConcurrencyNote,
  refreshPeriodicProductPermission,
  replacePeriodicProductPermission,
  revokePeriodicProductPermission,
} from "../payment/autonomous/periodic-product-runtime.ts";
import { selectPeriodicPermission } from "../payment/autonomous/periodic-product-store.ts";
import {
  selectFundablePeriodicPermission,
  type PeriodicProductPermissionRecord,
} from "../payment/autonomous/periodic-product-types.ts";
import type { Hex } from "viem";

const BROWSER_X402_SERVER_ACTION_MODE =
  "D12.3B2_NEXT_SERVER_ACTIONS / LIVE_UI_ONE_SHOT / OPTION_B_INACTIVE" as const;

type HarnessEntry = {
  store: ReturnType<typeof createProcessLocalBrowserSigningSessionStore>;
  durableAuth: ReturnType<typeof openDurableAuthConsumptionStore>;
  ledger: ReturnType<typeof openAttemptLedger>;
  attemptId: string;
  payer: `0x${string}`;
  consumptionKey: string;
};

function harnessMap(): Map<string, HarnessEntry> {
  const g = globalThis as typeof globalThis & {
    __d123a1Harness?: Map<string, HarnessEntry>;
  };
  if (!g.__d123a1Harness) g.__d123a1Harness = new Map();
  return g.__d123a1Harness;
}

function loadFixtureEnvelope(repoRoot = process.cwd()): PaymentRequiredEnvelope {
  return JSON.parse(
    readFileSync(
      join(
        repoRoot,
        "docs/day9/evidence/d92a/d92a-jambo-unpaid-challenge.payment-required.decoded.json",
      ),
      "utf8",
    ),
  ) as PaymentRequiredEnvelope;
}

function freshApprovalFingerprint(): string {
  return `d123a1ui${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.slice(
    0,
    32,
  );
}

function assertNoLiveQueryOverrides(payload: Record<string, unknown>): void {
  rejectUntrustedBrowserX402ClientFlags(payload);
  const banned = [
    "live",
    "enableLive",
    "openGate",
    "realSigning",
    "livePayment",
  ] as const;
  for (const key of banned) {
    if (key in payload && payload[key] != null) {
      throw new Error(`untrusted live override rejected: ${key}`);
    }
  }
}

/** Bigint-safe typed-data for RSC / browser JSON boundary. */
function serializeTypedDataForClient(
  typedData: TypedDataSignRequest,
): TypedDataSignRequest {
  return JSON.parse(
    JSON.stringify(typedData, (_k, v) =>
      typeof v === "bigint" ? v.toString() : v,
    ),
  ) as TypedDataSignRequest;
}

export type BrowserX402OfflineHarnessResult = {
  readonly ok: true;
  readonly mode: typeof BROWSER_X402_SERVER_ACTION_MODE;
  readonly labeledOffline: true;
  readonly liveVerified: false;
  readonly liveGateOpen: false;
  readonly paymentReady: false;
  readonly optionBActive: false;
  readonly cryptoVerified: boolean;
  readonly sessionId: string;
  readonly sessionPhase: BrowserSigningSessionRecord["phase"];
  readonly typedDataFingerprint: string;
  readonly paymentSignatureHeaderLength: number;
  readonly settlementVerified: boolean;
  readonly notes: readonly string[];
  readonly realAuthorizeAvailable: false;
} | {
  readonly ok: false;
  readonly mode: typeof BROWSER_X402_SERVER_ACTION_MODE;
  readonly error: string;
  readonly liveGateOpen: false;
  readonly paymentReady: false;
};

/**
 * Controlled offline Architecture A harness via real Next server action.
 * Isolated test key signs exact SDK typed-data; crypto-verified server-side.
 * Does not enable the real Authorize payment button / live path.
 */
export async function actionRunBrowserX402OfflineFixtureJourney(
  payload: Record<string, unknown> = {},
): Promise<BrowserX402OfflineHarnessResult> {
  try {
    assertNoLiveQueryOverrides(payload);
    if (CLOSED_LIVE_EXECUTION_GATE.open) {
      return {
        ok: false,
        mode: BROWSER_X402_SERVER_ACTION_MODE,
        error: "refusing offline harness while live gate unexpectedly open",
        liveGateOpen: false,
        paymentReady: false,
      };
    }

    const liveReadiness = assessGuardedLiveBrowserBuyerReadiness({
      gate: CLOSED_LIVE_EXECUTION_GATE,
    });
    if (liveReadiness.ready) {
      return {
        ok: false,
        mode: BROWSER_X402_SERVER_ACTION_MODE,
        error: "guarded live buyer unexpectedly ready",
        liveGateOpen: false,
        paymentReady: false,
      };
    }

    const authorize = assessBrowserPaymentSigningAvailability({
      gate: CLOSED_LIVE_EXECUTION_GATE,
      walletConnected: true,
      jamboNetworkReady: true,
    });
    if (authorize.canPromptWallet) {
      return {
        ok: false,
        mode: BROWSER_X402_SERVER_ACTION_MODE,
        error: "real authorize must stay unavailable while gate closed",
        liveGateOpen: false,
        paymentReady: false,
      };
    }

    const envelope = loadFixtureEnvelope();
    const isolated = createIsolatedTestSigner();
    const dir = mkdtempSync(join(tmpdir(), "agenthire-d123a1-action-"));
    const ledgerPath = join(dir, "attempt-ledger.json");
    const durableAuthPath = join(dir, "durable-auth.json");

    const result = await runBrowserX402OfflineJourney({
      envelope,
      payer: isolated.address,
      approvalFingerprint: freshApprovalFingerprint(),
      hireId:
        typeof payload.hireId === "string" ? payload.hireId : "hire-d123a1-ui",
      ledgerPath,
      durableAuthPath,
      signatureVerification: "eip712-crypto",
      signTypedData: (typedData) => isolated.signTypedData(typedData),
      settlementFixture: {
        network: "eip155:84532",
        txHash:
          "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        status: "success",
        transfer: {
          asset: pinExactEip3009Offer({
            offer: envelope.accepts[0]!,
            resourceUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
          }).asset,
          from: isolated.address,
          to: pinExactEip3009Offer({
            offer: envelope.accepts[0]!,
            resourceUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
          }).payTo,
          amountAtomic: "1000",
        },
      },
    });

    return {
      ok: true,
      mode: BROWSER_X402_SERVER_ACTION_MODE,
      labeledOffline: true,
      liveVerified: false,
      liveGateOpen: false,
      paymentReady: false,
      optionBActive: false,
      cryptoVerified: result.cryptoVerified,
      sessionId: result.session.sessionId,
      sessionPhase: result.session.phase,
      typedDataFingerprint: result.typedDataFingerprint,
      paymentSignatureHeaderLength: result.paymentSignatureHeader.length,
      settlementVerified: result.settlement.verified,
      notes: result.notes,
      realAuthorizeAvailable: false,
    };
  } catch (err) {
    return {
      ok: false,
      mode: BROWSER_X402_SERVER_ACTION_MODE,
      error: err instanceof Error ? err.message : String(err),
      liveGateOpen: false,
      paymentReady: false,
    };
  }
}

export type BrowserX402PrepActionResult = {
  readonly ok: true;
  readonly mode: typeof BROWSER_X402_SERVER_ACTION_MODE;
  readonly sessionId: string;
  readonly typedDataFingerprint: string;
  readonly typedData: TypedDataSignRequest;
  readonly expiresAt: string;
  readonly validBefore: string;
  readonly phase: BrowserSigningSessionRecord["phase"];
  readonly payer: `0x${string}`;
  readonly consumptionKeyPrefix: string;
  readonly durableReserved: true;
  readonly liveGateOpen: false;
  readonly paymentReady: false;
  readonly cryptoPath: true;
  readonly actionName: "actionPrepareBrowserX402OfflineSigning";
} | {
  readonly ok: false;
  readonly mode: typeof BROWSER_X402_SERVER_ACTION_MODE;
  readonly error: string;
  readonly actionName: "actionPrepareBrowserX402OfflineSigning";
};

/**
 * Stage-1 prep via Next server action (process-local continuation).
 * Returns exact SDK typed-data for browser EIP-1193 eth_signTypedData_v4.
 * Durable pre-sign reservation is recorded BEFORE typed-data is returned.
 */
export async function actionPrepareBrowserX402OfflineSigning(payload: {
  readonly hireId?: string;
  readonly approvalFingerprint?: string;
  /** Connected / injected mock wallet address that will EIP-1193-sign. */
  readonly payer: `0x${string}`;
}): Promise<BrowserX402PrepActionResult> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    if (!payload.payer || !/^0x[0-9a-fA-F]{40}$/.test(payload.payer)) {
      return {
        ok: false,
        mode: BROWSER_X402_SERVER_ACTION_MODE,
        error: "payer required (browser wallet / isolated fixture address)",
        actionName: "actionPrepareBrowserX402OfflineSigning",
      };
    }
    const envelope = loadFixtureEnvelope();
    const payer = getAddress(payload.payer) as `0x${string}`;
    const dir = mkdtempSync(join(tmpdir(), "agenthire-d123a1-prep-"));
    const ledgerPath = join(dir, "attempt-ledger.json");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const durableAuth = openDurableAuthConsumptionStore(
      join(dir, "durable-auth.json"),
    );
    const store = createProcessLocalBrowserSigningSessionStore();

    const prepared: PreparedBrowserX402Signing =
      await prepareBrowserX402Signing({
        envelope,
        payer,
        approvalFingerprint:
          payload.approvalFingerprint ?? freshApprovalFingerprint(),
        hireId: payload.hireId ?? null,
        ledger,
        sessionStore: store,
        durableAuthStore: durableAuth,
        gate: CLOSED_LIVE_EXECUTION_GATE,
      });

    harnessMap().set(prepared.session.sessionId, {
      store,
      durableAuth,
      ledger,
      attemptId: prepared.attempt.attemptId,
      payer,
      consumptionKey: prepared.consumptionKey,
    });

    if (!prepared.session.expiresAt || !prepared.session.validBefore) {
      return {
        ok: false,
        mode: BROWSER_X402_SERVER_ACTION_MODE,
        error: "prep missing bounded expiresAt/validBefore",
        actionName: "actionPrepareBrowserX402OfflineSigning",
      };
    }

    return {
      ok: true,
      mode: BROWSER_X402_SERVER_ACTION_MODE,
      sessionId: prepared.session.sessionId,
      typedDataFingerprint: prepared.typedDataFingerprint,
      typedData: serializeTypedDataForClient(prepared.typedData),
      expiresAt: prepared.session.expiresAt,
      validBefore: prepared.session.validBefore,
      phase: prepared.session.phase,
      payer,
      consumptionKeyPrefix: prepared.consumptionKey.slice(0, 12),
      durableReserved: true,
      liveGateOpen: false,
      paymentReady: false,
      cryptoPath: true,
      actionName: "actionPrepareBrowserX402OfflineSigning",
    };
  } catch (err) {
    return {
      ok: false,
      mode: BROWSER_X402_SERVER_ACTION_MODE,
      error: err instanceof Error ? err.message : String(err),
      actionName: "actionPrepareBrowserX402OfflineSigning",
    };
  }
}

export type BrowserX402CompleteActionResult = {
  readonly ok: true;
  readonly mode: typeof BROWSER_X402_SERVER_ACTION_MODE;
  readonly sessionId: string;
  readonly cryptoVerified: boolean;
  readonly phase: BrowserSigningSessionRecord["phase"];
  readonly wirePayTo: string;
  readonly wireAsset: string;
  readonly settlementVerified: boolean;
  readonly livePayment: false;
  readonly eip1193BrowserSigned: true;
  readonly actionName: "actionCompleteBrowserX402OfflineSigning";
} | {
  readonly ok: false;
  readonly mode: typeof BROWSER_X402_SERVER_ACTION_MODE;
  readonly error: string;
  readonly actionName: "actionCompleteBrowserX402OfflineSigning";
};

/**
 * Stage-2 complete via Next server action using the process-local harness map.
 * Signature MUST come from browser EIP-1193 eth_signTypedData_v4 (client).
 * Server never re-signs; it crypto-verifies and continues the deferred SDK Promise.
 */
export async function actionCompleteBrowserX402OfflineSigning(payload: {
  readonly sessionId: string;
  readonly signature: `0x${string}`;
}): Promise<BrowserX402CompleteActionResult> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    if (
      !payload.signature ||
      typeof payload.signature !== "string" ||
      !/^0x[0-9a-fA-F]+$/.test(payload.signature)
    ) {
      return {
        ok: false,
        mode: BROWSER_X402_SERVER_ACTION_MODE,
        error: "browser EIP-1193 signature required",
        actionName: "actionCompleteBrowserX402OfflineSigning",
      };
    }
    const entry = harnessMap().get(payload.sessionId);
    if (!entry) {
      return {
        ok: false,
        mode: BROWSER_X402_SERVER_ACTION_MODE,
        error:
          "harness session not found in this process (deferred continuation is process-local; no auto-reconstruct)",
        actionName: "actionCompleteBrowserX402OfflineSigning",
      };
    }

    const completed: CompletedBrowserX402Signing =
      await completeBrowserX402Signing({
        sessionId: payload.sessionId,
        signature: payload.signature,
        sessionStore: entry.store,
        durableAuthStore: entry.durableAuth,
        signatureVerification: "eip712-crypto",
      });

    const attempt = entry.ledger
      .list()
      .find((r) => r.attemptId === entry.attemptId);
    let settlementVerified = false;
    if (attempt) {
      await submitBrowserX402OfflineTransport({
        sessionId: payload.sessionId,
        attempt,
        ledger: entry.ledger,
        paymentSignatureHeader: completed.paymentSignatureHeader,
        sessionStore: entry.store,
        gate: CLOSED_LIVE_EXECUTION_GATE,
      });
      const session = entry.store.get(payload.sessionId);
      const settlement = verifySettlementFixture(
        {
          network: "eip155:84532",
          txHash:
            "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          status: "success",
          transfer: {
            asset: session.binding.asset,
            from: entry.payer,
            to: session.binding.payTo,
            amountAtomic: session.binding.amountAtomic,
          },
        },
        {
          network: "eip155:84532",
          asset: session.binding.asset,
          payTo: session.binding.payTo,
          amountAtomic: session.binding.amountAtomic,
          payer: entry.payer,
          attemptId: attempt.attemptId,
        },
      );
      settlementVerified = settlement.verified;
      entry.store.updatePhase(
        payload.sessionId,
        settlement.verified ? "SETTLED_FIXTURE" : "FAILED",
        {
          notes: [
            settlement.verified
              ? "d12.3a1-fixture-settlement-verified"
              : "d12.3a1-fixture-settlement-failed",
          ],
        },
      );
    }

    // One-shot: drop harness entry after successful complete.
    harnessMap().delete(payload.sessionId);

    return {
      ok: true,
      mode: BROWSER_X402_SERVER_ACTION_MODE,
      sessionId: payload.sessionId,
      cryptoVerified: completed.cryptoVerified,
      phase: entry.store.get(payload.sessionId).phase,
      wirePayTo: completed.wirePayTo,
      wireAsset: completed.wireAsset,
      settlementVerified,
      livePayment: false,
      eip1193BrowserSigned: true,
      actionName: "actionCompleteBrowserX402OfflineSigning",
    };
  } catch (err) {
    return {
      ok: false,
      mode: BROWSER_X402_SERVER_ACTION_MODE,
      error: err instanceof Error ? err.message : String(err),
      actionName: "actionCompleteBrowserX402OfflineSigning",
    };
  }
}

/** Honesty probe: real authorize stays unavailable while gate closed. */
export async function actionAssessBrowserX402AuthorizeAvailability(): Promise<{
  readonly canPromptWallet: false | boolean;
  readonly paymentReady: false;
  readonly liveGateOpen: false;
  readonly code: string;
}> {
  const availability = assessBrowserPaymentSigningAvailability({
    gate: CLOSED_LIVE_EXECUTION_GATE,
    walletConnected: true,
    jamboNetworkReady: true,
  });
  return {
    canPromptWallet: availability.canPromptWallet,
    paymentReady: false,
    liveGateOpen: false,
    code: availability.code,
  };
}

export type LiveUiPathActionResult = {
  readonly ok: true;
  readonly mode: typeof BROWSER_X402_SERVER_ACTION_MODE;
  readonly actionName: "actionAssessLiveBrowserX402UiPath";
  readonly assessment: LiveUiPathAssessment;
  readonly beyondFixture: true;
  readonly authorizeDisabled: true;
  readonly livePayment: false;
  readonly signed: false;
} | {
  readonly ok: false;
  readonly mode: typeof BROWSER_X402_SERVER_ACTION_MODE;
  readonly actionName: "actionAssessLiveBrowserX402UiPath";
  readonly error: string;
  readonly livePayment: false;
  readonly signed: false;
};

/**
 * D12.3-A2 — Assess Architecture A live UI path (steps 1–16) without signing.
 * Optional unpaid envelope proves pin/wire path beyond fixture-only.
 * Never opens gate, never prompts wallet, never submits paid transport.
 */
export async function actionAssessLiveBrowserX402UiPath(payload: {
  readonly hireId?: string;
  readonly walletConnected?: boolean;
  readonly jamboNetworkReady?: boolean;
  /** Optional decoded PaymentRequired envelope (live unpaid quote). */
  readonly envelope?: PaymentRequiredEnvelope | null;
} = {}): Promise<LiveUiPathActionResult> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    if (CLOSED_LIVE_EXECUTION_GATE.open) {
      return {
        ok: false,
        mode: BROWSER_X402_SERVER_ACTION_MODE,
        actionName: "actionAssessLiveBrowserX402UiPath",
        error: "refusing live UI assess while live gate unexpectedly open",
        livePayment: false,
        signed: false,
      };
    }

    const assessment = assessLiveUiPath({
      envelope: payload.envelope ?? null,
      walletConnected: payload.walletConnected === true,
      jamboNetworkReady: payload.jamboNetworkReady === true,
    });

    if (!assessment.authorizeDisabled || assessment.liveBuyerReady) {
      return {
        ok: false,
        mode: BROWSER_X402_SERVER_ACTION_MODE,
        actionName: "actionAssessLiveBrowserX402UiPath",
        error: "live UI assess integrity failure — authorize/liveBuyer must stay blocked",
        livePayment: false,
        signed: false,
      };
    }

    return {
      ok: true,
      mode: BROWSER_X402_SERVER_ACTION_MODE,
      actionName: "actionAssessLiveBrowserX402UiPath",
      assessment,
      beyondFixture: true,
      authorizeDisabled: true,
      livePayment: false,
      signed: false,
    };
  } catch (err) {
    return {
      ok: false,
      mode: BROWSER_X402_SERVER_ACTION_MODE,
      actionName: "actionAssessLiveBrowserX402UiPath",
      error: err instanceof Error ? err.message : String(err),
      livePayment: false,
      signed: false,
    };
  }
}

export type LiveUiHandlerChainActionResult = {
  readonly ok: true;
  readonly mode: typeof BROWSER_X402_SERVER_ACTION_MODE;
  readonly actionName: "actionProveLiveBrowserX402HandlerChain";
  readonly proof: LiveUiHandlerChainProof;
  readonly beyondAssessor: true;
  readonly assessorAlone: false;
  readonly authorizeDisabled: true;
  readonly realWalletTypedDataIssued: false;
  readonly signatureRequested: false;
  readonly livePayment: false;
  readonly signed: false;
} | {
  readonly ok: false;
  readonly mode: typeof BROWSER_X402_SERVER_ACTION_MODE;
  readonly actionName: "actionProveLiveBrowserX402HandlerChain";
  readonly error: string;
  readonly livePayment: false;
  readonly signed: false;
  readonly realWalletTypedDataIssued: false;
};

/**
 * D12.3-B1 — Prove Authorize→prep→typed-data→wallet→complete→SDK→live transport
 * handlers beyond assessor-only. Never issues typed-data to a real wallet,
 * never prompts a real signature, never submits paid transport, never opens gate.
 */
export async function actionProveLiveBrowserX402HandlerChain(
  payload: Record<string, unknown> = {},
): Promise<LiveUiHandlerChainActionResult> {
  try {
    assertNoLiveQueryOverrides(payload);
    if (CLOSED_LIVE_EXECUTION_GATE.open) {
      return {
        ok: false,
        mode: BROWSER_X402_SERVER_ACTION_MODE,
        actionName: "actionProveLiveBrowserX402HandlerChain",
        error: "refusing handler-chain proof while live gate unexpectedly open",
        livePayment: false,
        signed: false,
        realWalletTypedDataIssued: false,
      };
    }

    const proof = await proveLiveUiHandlerChain();
    if (
      !proof.beyondAssessor ||
      proof.assessorAlone ||
      !proof.authorizeDisabled ||
      proof.realWalletTypedDataIssued ||
      proof.signatureRequested ||
      proof.signed ||
      proof.paid ||
      proof.gateOpen
    ) {
      return {
        ok: false,
        mode: BROWSER_X402_SERVER_ACTION_MODE,
        actionName: "actionProveLiveBrowserX402HandlerChain",
        error: "handler-chain proof integrity failure",
        livePayment: false,
        signed: false,
        realWalletTypedDataIssued: false,
      };
    }

    return {
      ok: true,
      mode: BROWSER_X402_SERVER_ACTION_MODE,
      actionName: "actionProveLiveBrowserX402HandlerChain",
      proof,
      beyondAssessor: true,
      assessorAlone: false,
      authorizeDisabled: true,
      realWalletTypedDataIssued: false,
      signatureRequested: false,
      livePayment: false,
      signed: false,
    };
  } catch (err) {
    return {
      ok: false,
      mode: BROWSER_X402_SERVER_ACTION_MODE,
      actionName: "actionProveLiveBrowserX402HandlerChain",
      error: err instanceof Error ? err.message : String(err),
      livePayment: false,
      signed: false,
      realWalletTypedDataIssued: false,
    };
  }
}

/** D12.3-B2 — snapshot live UI execution session (no side effects). */
export async function actionGetLiveUiExecutionSnapshot(): Promise<
  ReturnType<typeof getLiveUiExecutionSnapshot>
> {
  return getLiveUiExecutionSnapshot();
}

/**
 * D12.3-B2 Task F — load at most one fresh unpaid quote and build confirmation
 * context. Never issues executable signing data. Gate stays closed.
 */
export async function actionLoadFinalFreshLiveQuote(
  payload: Record<string, unknown> = {},
): Promise<{
  readonly ok: true;
  readonly actionName: "actionLoadFinalFreshLiveQuote";
  readonly context: LiveAuthorizationContext;
  readonly unsignedChallenges: 1;
  readonly gateOpen: false;
  readonly executableSigningIssued: false;
} | {
  readonly ok: false;
  readonly actionName: "actionLoadFinalFreshLiveQuote";
  readonly error: string;
  readonly gateOpen: false;
}> {
  try {
    assertNoLiveQueryOverrides(payload);
    const result = await loadFinalFreshLiveQuote();
    if (!result.ok) {
      return {
        ok: false,
        actionName: "actionLoadFinalFreshLiveQuote",
        error: result.error,
        gateOpen: false,
      };
    }
    return {
      ok: true,
      actionName: "actionLoadFinalFreshLiveQuote",
      context: result.context,
      unsignedChallenges: 1,
      gateOpen: false,
      executableSigningIssued: false,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionLoadFinalFreshLiveQuote",
      error: err instanceof Error ? err.message : String(err),
      gateOpen: false,
    };
  }
}

/**
 * D12.3-B2 — Product Owner confirms exact fresh terms in UI.
 * Activates scoped one-shot permission. Still no typed-data until Authorize.
 */
export async function actionConfirmFreshLiveAuthorizationTerms(payload: {
  readonly approvalFingerprint: string;
  readonly confirmedBy: "product-owner";
}): Promise<{
  readonly ok: true;
  readonly actionName: "actionConfirmFreshLiveAuthorizationTerms";
  readonly gateOpen: true;
  readonly optionBActive: false;
  readonly experimentalActive: true;
  readonly executableSigningIssued: false;
} | {
  readonly ok: false;
  readonly actionName: "actionConfirmFreshLiveAuthorizationTerms";
  readonly error: string;
  readonly gateOpen: boolean;
}> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    // Client cannot invent confirmation via live flags — server binds fingerprint.
    const result = confirmFreshLiveAuthorizationTerms({
      approvalFingerprint: payload.approvalFingerprint,
      confirmedBy: payload.confirmedBy,
    });
    if (!result.ok) {
      return {
        ok: false,
        actionName: "actionConfirmFreshLiveAuthorizationTerms",
        error: result.error,
        gateOpen: result.gateOpen,
      };
    }
    return {
      ok: true,
      actionName: "actionConfirmFreshLiveAuthorizationTerms",
      gateOpen: true,
      optionBActive: false,
      experimentalActive: true,
      executableSigningIssued: false,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionConfirmFreshLiveAuthorizationTerms",
      error: err instanceof Error ? err.message : String(err),
      gateOpen: false,
    };
  }
}

/**
 * D12.3-B2 Authorize stage-1 — after PO confirm, return exact typed-data for
 * the connected EIP-1193 wallet. Max one prep.
 */
export async function actionPrepareLiveBrowserX402Signing(payload: {
  readonly hireId?: string;
  readonly payer: `0x${string}`;
}): Promise<{
  readonly ok: true;
  readonly actionName: "actionPrepareLiveBrowserX402Signing";
  readonly sessionId: string;
  readonly typedData: TypedDataSignRequest;
  readonly typedDataFingerprint: string;
  readonly expiresAt: string;
  readonly validBefore: string;
  readonly approvalFingerprint: string;
  readonly livePayment: true;
  readonly gateOpen: true;
} | {
  readonly ok: false;
  readonly actionName: "actionPrepareLiveBrowserX402Signing";
  readonly error: string;
}> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    if (!payload.payer || !/^0x[0-9a-fA-F]{40}$/.test(payload.payer)) {
      return {
        ok: false,
        actionName: "actionPrepareLiveBrowserX402Signing",
        error: "payer required (connected browser wallet)",
      };
    }
    const result = await prepareLiveBrowserUiSigning({
      payer: getAddress(payload.payer) as `0x${string}`,
      hireId: payload.hireId ?? null,
    });
    if (!result.ok) {
      return {
        ok: false,
        actionName: "actionPrepareLiveBrowserX402Signing",
        error: result.error,
      };
    }
    return {
      ok: true,
      actionName: "actionPrepareLiveBrowserX402Signing",
      sessionId: result.sessionId,
      typedData: serializeTypedDataForClient(result.typedData),
      typedDataFingerprint: result.typedDataFingerprint,
      expiresAt: result.expiresAt,
      validBefore: result.validBefore,
      approvalFingerprint: result.approvalFingerprint,
      livePayment: true,
      gateOpen: true,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionPrepareLiveBrowserX402Signing",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * D12.3-B2 Authorize stage-2 — crypto verify, SDK resume, one live pay,
 * settlement verify, close permission.
 */
export async function actionCompleteLiveBrowserX402Signing(payload: {
  readonly sessionId: string;
  readonly signature: `0x${string}`;
}): Promise<{
  readonly ok: boolean;
  readonly actionName: "actionCompleteLiveBrowserX402Signing";
  readonly result: LiveUiExecutionResult;
} | {
  readonly ok: false;
  readonly actionName: "actionCompleteLiveBrowserX402Signing";
  readonly error: string;
}> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    if (!payload.sessionId || !payload.signature) {
      return {
        ok: false,
        actionName: "actionCompleteLiveBrowserX402Signing",
        error: "sessionId and signature required",
      };
    }
    if (!/^0x[0-9a-fA-F]+$/.test(payload.signature)) {
      return {
        ok: false,
        actionName: "actionCompleteLiveBrowserX402Signing",
        error: "signature must be hex",
      };
    }
    const result = await completeLiveBrowserUiSigning({
      sessionId: payload.sessionId,
      signature: payload.signature,
    });
    return {
      ok: result.ok,
      actionName: "actionCompleteLiveBrowserX402Signing",
      result,
    };
  } catch (err) {
    closeLiveUiExecutionPermission("complete action exception — gate closed");
    return {
      ok: false,
      actionName: "actionCompleteLiveBrowserX402Signing",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/* ─── D13.5-A — Hire-scoped ExperimentScope product-UI actions ─── */

type ScopedHarnessEntry = {
  store: ReturnType<typeof createProcessLocalBrowserSigningSessionStore>;
  durableAuth: ReturnType<typeof openDurableAuthConsumptionStore>;
  ledger: ReturnType<typeof openAttemptLedger>;
  attemptId: string;
  payer: `0x${string}`;
  scope: ExperimentScope;
  evidenceDir: string;
  pathKind: ApplicationPathKind;
  label: HireScopedProviderLabel;
};

function scopedHarnessMap(): Map<string, ScopedHarnessEntry> {
  const g = globalThis as typeof globalThis & {
    __d135aScopedHarness?: Map<string, ScopedHarnessEntry>;
  };
  if (!g.__d135aScopedHarness) g.__d135aScopedHarness = new Map();
  return g.__d135aScopedHarness;
}

function loadScopedFixtureEnvelope(
  pathKind: ApplicationPathKind,
  repoRoot = process.cwd(),
): PaymentRequiredEnvelope {
  if (pathKind === "agent402-draft") {
    const fixture = JSON.parse(
      readFileSync(
        join(repoRoot, "tests/fixtures/d134/agent402-multi-accept.json"),
        "utf8",
      ),
    ) as { envelope: PaymentRequiredEnvelope };
    return fixture.envelope;
  }
  if (pathKind === "pga-draft") {
    const fixture = JSON.parse(
      readFileSync(
        join(repoRoot, "tests/fixtures/d134/pga-wallet-facts-challenge.json"),
        "utf8",
      ),
    ) as { envelope: PaymentRequiredEnvelope };
    return fixture.envelope;
  }
  return loadFixtureEnvelope(repoRoot);
}

function defaultScopedServiceBody(pathKind: ApplicationPathKind): unknown {
  if (pathKind === "agent402-draft") {
    return { valid: true, errors: [] };
  }
  if (pathKind === "pga-draft") {
    return {
      address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      chain: "base",
      chain_id: 8453,
      type: "EOA",
      first_transaction: null,
      transaction_count: 0,
      balances: { eth: 0, usdc: 0 },
      top_tokens: [],
      contracts_created: null,
      sources: [],
      generated_at: new Date().toISOString(),
      disclaimer: "d135a-offline-fixture",
    };
  }
  return { ok: true, demo: "jambo" };
}

export type HireScopedPrepActionResult = {
  readonly ok: true;
  readonly mode: typeof HIRE_SCOPED_HANDLER_CHAIN_MODE;
  readonly actionName: "actionPrepareHireScopedOfflineSigning";
  readonly pathKind: ApplicationPathKind;
  readonly label: HireScopedProviderLabel;
  readonly experimentId: string;
  readonly chainId: number;
  readonly sessionId: string;
  readonly typedDataFingerprint: string;
  readonly typedData: TypedDataSignRequest;
  readonly expiresAt: string;
  readonly validBefore: string;
  readonly payer: `0x${string}`;
  readonly authorizeExecutable: false;
  readonly liveGateOpen: false;
  readonly mainnetPaymentAuthorized: false;
  readonly silentJamboFallback: false;
} | {
  readonly ok: false;
  readonly mode: typeof HIRE_SCOPED_HANDLER_CHAIN_MODE;
  readonly actionName: "actionPrepareHireScopedOfflineSigning";
  readonly error: string;
  readonly authorizeExecutable: false;
  readonly liveGateOpen: false;
};

/**
 * Product-UI Hire prep with explicit ExperimentScope (Agent402/PGA/Jambo).
 * No silent Jambo default for Mainnet pathKinds.
 */
export async function actionPrepareHireScopedOfflineSigning(payload: {
  readonly pathKind: ApplicationPathKind;
  readonly payer: `0x${string}`;
  readonly hireId?: string;
}): Promise<HireScopedPrepActionResult> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    if (!payload.payer || !/^0x[0-9a-fA-F]{40}$/.test(payload.payer)) {
      return {
        ok: false,
        mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
        actionName: "actionPrepareHireScopedOfflineSigning",
        error: "payer required (isolated fixture / browser wallet address)",
        authorizeExecutable: false,
        liveGateOpen: false,
      };
    }
    // Refuse Mainnet executable auth in this task.
    const resolved = resolveExperimentScopeForHirePath(payload.pathKind);
    if (
      (resolved.label === "agent402" || resolved.label === "pga") &&
      resolved.authorizeExecutable !== false
    ) {
      return {
        ok: false,
        mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
        actionName: "actionPrepareHireScopedOfflineSigning",
        error: "Mainnet Authorize must remain non-executable",
        authorizeExecutable: false,
        liveGateOpen: false,
      };
    }

    const envelope = loadScopedFixtureEnvelope(payload.pathKind);
    const prepared = await prepareHireScopedOfflineSigning({
      pathKind: payload.pathKind,
      envelope,
      payer: getAddress(payload.payer) as `0x${string}`,
      hireId: payload.hireId ?? null,
    });

    scopedHarnessMap().set(prepared.sessionId, {
      store: prepared.store,
      durableAuth: prepared.durableAuth,
      ledger: prepared.ledger,
      attemptId: prepared.attemptId,
      payer: getAddress(payload.payer) as `0x${string}`,
      scope: prepared.scope,
      evidenceDir: prepared.evidenceDir,
      pathKind: payload.pathKind,
      label: prepared.label,
    });

    return {
      ok: true,
      mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
      actionName: "actionPrepareHireScopedOfflineSigning",
      pathKind: payload.pathKind,
      label: prepared.label,
      experimentId: prepared.scope.experimentId,
      chainId: prepared.scope.chainId,
      sessionId: prepared.sessionId,
      typedDataFingerprint: prepared.typedDataFingerprint,
      typedData: serializeTypedDataForClient(prepared.typedData),
      expiresAt: prepared.expiresAt,
      validBefore: prepared.validBefore,
      payer: getAddress(payload.payer) as `0x${string}`,
      authorizeExecutable: false,
      liveGateOpen: false,
      mainnetPaymentAuthorized: false,
      silentJamboFallback: false,
    };
  } catch (err) {
    return {
      ok: false,
      mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
      actionName: "actionPrepareHireScopedOfflineSigning",
      error: err instanceof Error ? err.message : String(err),
      authorizeExecutable: false,
      liveGateOpen: false,
    };
  }
}

export type HireScopedCompleteActionResult = {
  readonly ok: true;
  readonly mode: typeof HIRE_SCOPED_HANDLER_CHAIN_MODE;
  readonly actionName: "actionCompleteHireScopedOfflineSigning";
  readonly pathKind: ApplicationPathKind;
  readonly label: HireScopedProviderLabel;
  readonly experimentId: string;
  readonly chainId: number;
  readonly sessionId: string;
  readonly cryptoVerified: boolean;
  readonly settlementVerified: boolean;
  readonly settlementSource: "live-readonly";
  readonly serviceKind: string;
  readonly durableUnsigned: 0 | 1;
  readonly durableSigning: 0 | 1;
  readonly durablePaid: 0 | 1;
  readonly livePayment: false;
  readonly authorizeExecutable: false;
  readonly mainnetPaymentAuthorized: false;
} | {
  readonly ok: false;
  readonly mode: typeof HIRE_SCOPED_HANDLER_CHAIN_MODE;
  readonly actionName: "actionCompleteHireScopedOfflineSigning";
  readonly error: string;
  readonly livePayment: false;
  readonly authorizeExecutable: false;
};

/**
 * Product-UI Hire complete → service dispatch → live settlement verifier
 * (injected RPC). Never opens Mainnet payment authorization.
 */
export async function actionCompleteHireScopedOfflineSigning(payload: {
  readonly sessionId: string;
  readonly signature: `0x${string}`;
}): Promise<HireScopedCompleteActionResult> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    if (
      !payload.signature ||
      typeof payload.signature !== "string" ||
      !/^0x[0-9a-fA-F]+$/.test(payload.signature)
    ) {
      return {
        ok: false,
        mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
        actionName: "actionCompleteHireScopedOfflineSigning",
        error: "browser EIP-1193 signature required",
        livePayment: false,
        authorizeExecutable: false,
      };
    }
    const entry = scopedHarnessMap().get(payload.sessionId);
    if (!entry) {
      return {
        ok: false,
        mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
        actionName: "actionCompleteHireScopedOfflineSigning",
        error: "scoped hire harness session not found in this process",
        livePayment: false,
        authorizeExecutable: false,
      };
    }

    const completed = await completeHireScopedOfflineSigning({
      pathKind: entry.pathKind,
      scope: entry.scope,
      evidenceDir: entry.evidenceDir,
      sessionId: payload.sessionId,
      attemptId: entry.attemptId,
      signature: payload.signature,
      payer: entry.payer,
      store: entry.store,
      durableAuth: entry.durableAuth,
      ledger: entry.ledger,
      serviceBody: defaultScopedServiceBody(entry.pathKind),
    });

    scopedHarnessMap().delete(payload.sessionId);

    if (!completed.ok) {
      return {
        ok: false,
        mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
        actionName: "actionCompleteHireScopedOfflineSigning",
        error: `scoped complete failed (settlementVerified=${completed.settlement.verified} source=${completed.settlement.source})`,
        livePayment: false,
        authorizeExecutable: false,
      };
    }

    return {
      ok: true,
      mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
      actionName: "actionCompleteHireScopedOfflineSigning",
      pathKind: entry.pathKind,
      label: entry.label,
      experimentId: entry.scope.experimentId,
      chainId: entry.scope.chainId,
      sessionId: payload.sessionId,
      cryptoVerified: completed.cryptoVerified,
      settlementVerified: completed.settlement.verified,
      settlementSource: "live-readonly",
      serviceKind: completed.service.kind,
      durableUnsigned: completed.durableLimits.unsignedChallenges,
      durableSigning: completed.durableLimits.signingRequests,
      durablePaid: completed.durableLimits.paidRequests,
      livePayment: false,
      authorizeExecutable: false,
      mainnetPaymentAuthorized: false,
    };
  } catch (err) {
    return {
      ok: false,
      mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
      actionName: "actionCompleteHireScopedOfflineSigning",
      error: err instanceof Error ? err.message : String(err),
      livePayment: false,
      authorizeExecutable: false,
    };
  }
}

/**
 * One-shot Hire-scoped handler-chain proof for tests (not the B1 proof button).
 * Uses ExperimentScope + durable limits + live settlement verifier.
 */
export async function actionRunHireScopedOfflineHandlerChain(payload: {
  readonly pathKind: ApplicationPathKind;
}): Promise<{
  readonly ok: boolean;
  readonly mode: typeof HIRE_SCOPED_HANDLER_CHAIN_MODE;
  readonly actionName: "actionRunHireScopedOfflineHandlerChain";
  readonly pathKind: ApplicationPathKind;
  readonly label?: HireScopedProviderLabel;
  readonly experimentId?: string;
  readonly chainId?: number;
  readonly settlementSource?: "live-readonly";
  readonly settlementVerified?: boolean;
  readonly cryptoVerified?: boolean;
  readonly authorizeExecutable: false;
  readonly livePayment: false;
  readonly mainnetPaymentAuthorized: false;
  readonly silentJamboFallback: false;
  readonly error?: string;
  readonly handlers?: readonly string[];
}> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    const envelope = loadScopedFixtureEnvelope(payload.pathKind);
    const result = await runHireScopedOfflineHandlerChain({
      pathKind: payload.pathKind,
      envelope,
      serviceBody: defaultScopedServiceBody(payload.pathKind),
    });
    return {
      ok: result.ok,
      mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
      actionName: "actionRunHireScopedOfflineHandlerChain",
      pathKind: payload.pathKind,
      label: result.label,
      experimentId: result.scope.experimentId,
      chainId: result.scope.chainId,
      settlementSource: "live-readonly",
      settlementVerified: result.settlement.verified,
      cryptoVerified: result.cryptoVerified,
      authorizeExecutable: false,
      livePayment: false,
      mainnetPaymentAuthorized: false,
      silentJamboFallback: false,
      handlers: [...result.handlers],
    };
  } catch (err) {
    return {
      ok: false,
      mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
      actionName: "actionRunHireScopedOfflineHandlerChain",
      pathKind: payload.pathKind,
      authorizeExecutable: false,
      livePayment: false,
      mainnetPaymentAuthorized: false,
      silentJamboFallback: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** D13.7-B — bind PO Mainnet payer + read-only balances (no signing). */
export async function actionBindAgent402MainnetPayer(payload: {
  readonly payer: `0x${string}`;
  readonly chainId: number;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionBindAgent402MainnetPayer";
      readonly expectedPayer: `0x${string}`;
      readonly balances: BalanceSnapshot;
      readonly gateOpen: false;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionBindAgent402MainnetPayer";
      readonly error: string;
      readonly gateOpen: false;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    const result = await bindAgent402MainnetPayer({
      payer: getAddress(payload.payer) as `0x${string}`,
      chainId: payload.chainId,
    });
    if (!result.ok) {
      return {
        ok: false,
        actionName: "actionBindAgent402MainnetPayer",
        error: result.error,
        gateOpen: false,
      };
    }
    return {
      ok: true,
      actionName: "actionBindAgent402MainnetPayer",
      expectedPayer: result.expectedPayer,
      balances: result.balances,
      gateOpen: false,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionBindAgent402MainnetPayer",
      error: err instanceof Error ? err.message : String(err),
      gateOpen: false,
    };
  }
}

/** D13.7-B — exactly one fresh unpaid Agent402 Mainnet quote. */
export async function actionLoadAgent402MainnetFreshQuote(payload: Record<
  string,
  unknown
> = {}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionLoadAgent402MainnetFreshQuote";
      readonly context: Agent402MainnetAuthorizationContext;
      readonly unsignedChallenges: 1;
      readonly gateOpen: false;
      readonly executableSigningIssued: false;
      readonly source: "network" | "injected";
    }
  | {
      readonly ok: false;
      readonly actionName: "actionLoadAgent402MainnetFreshQuote";
      readonly error: string;
      readonly gateOpen: false;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload);
    const result = await loadAgent402MainnetFreshQuote();
    if (!result.ok) {
      return {
        ok: false,
        actionName: "actionLoadAgent402MainnetFreshQuote",
        error: result.error,
        gateOpen: false,
      };
    }
    return {
      ok: true,
      actionName: "actionLoadAgent402MainnetFreshQuote",
      context: result.context,
      unsignedChallenges: 1,
      gateOpen: false,
      executableSigningIssued: false,
      source: result.source,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionLoadAgent402MainnetFreshQuote",
      error: err instanceof Error ? err.message : String(err),
      gateOpen: false,
    };
  }
}

/** D13.7-B — PO confirms Agent402 Mainnet terms (opens one-shot gate). */
export async function actionConfirmAgent402MainnetTerms(payload: {
  readonly approvalFingerprint: string;
  readonly confirmedBy: "product-owner";
  readonly connectedPayer: `0x${string}`;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionConfirmAgent402MainnetTerms";
      readonly gateOpen: true;
      readonly optionBActive: false;
      readonly executableSigningIssued: false;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionConfirmAgent402MainnetTerms";
      readonly error: string;
      readonly gateOpen: boolean;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    const result = confirmAgent402MainnetTerms({
      approvalFingerprint: payload.approvalFingerprint,
      confirmedBy: payload.confirmedBy,
      connectedPayer: getAddress(payload.connectedPayer) as `0x${string}`,
    });
    if (!result.ok) {
      return {
        ok: false,
        actionName: "actionConfirmAgent402MainnetTerms",
        error: result.error,
        gateOpen: result.gateOpen,
      };
    }
    return {
      ok: true,
      actionName: "actionConfirmAgent402MainnetTerms",
      gateOpen: true,
      optionBActive: false,
      executableSigningIssued: false,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionConfirmAgent402MainnetTerms",
      error: err instanceof Error ? err.message : String(err),
      gateOpen: false,
    };
  }
}

/** D13.7-B Authorize stage-1 — typed-data for real Mainnet wallet. */
export async function actionPrepareAgent402MainnetLiveSigning(payload: {
  readonly hireId?: string;
  readonly payer: `0x${string}`;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionPrepareAgent402MainnetLiveSigning";
      readonly sessionId: string;
      readonly typedData: TypedDataSignRequest;
      readonly typedDataFingerprint: string;
      readonly expiresAt: string;
      readonly validBefore: string;
      readonly approvalFingerprint: string;
      readonly livePayment: true;
      readonly gateOpen: true;
      readonly chainId: 8453;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionPrepareAgent402MainnetLiveSigning";
      readonly error: string;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    if (!payload.payer || !/^0x[0-9a-fA-F]{40}$/.test(payload.payer)) {
      return {
        ok: false,
        actionName: "actionPrepareAgent402MainnetLiveSigning",
        error: "payer required (connected browser wallet on Base Mainnet)",
      };
    }
    const result = await prepareAgent402MainnetLiveSigning({
      payer: getAddress(payload.payer) as `0x${string}`,
      hireId: payload.hireId ?? null,
    });
    if (!result.ok) {
      return {
        ok: false,
        actionName: "actionPrepareAgent402MainnetLiveSigning",
        error: result.error,
      };
    }
    return {
      ok: true,
      actionName: "actionPrepareAgent402MainnetLiveSigning",
      sessionId: result.sessionId,
      typedData: serializeTypedDataForClient(result.typedData),
      typedDataFingerprint: result.typedDataFingerprint,
      expiresAt: result.expiresAt,
      validBefore: result.validBefore,
      approvalFingerprint: result.approvalFingerprint,
      livePayment: true,
      gateOpen: true,
      chainId: 8453,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionPrepareAgent402MainnetLiveSigning",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** D13.7-B Authorize stage-2 — verify, one paid POST, settle, close. */
export async function actionCompleteAgent402MainnetLiveSigning(payload: {
  readonly sessionId: string;
  readonly signature: `0x${string}`;
}): Promise<
  | {
      readonly ok: boolean;
      readonly actionName: "actionCompleteAgent402MainnetLiveSigning";
      readonly result: Agent402MainnetLiveResult;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionCompleteAgent402MainnetLiveSigning";
      readonly error: string;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    if (!payload.sessionId || !payload.signature) {
      return {
        ok: false,
        actionName: "actionCompleteAgent402MainnetLiveSigning",
        error: "sessionId and signature required",
      };
    }
    if (!/^0x[0-9a-fA-F]+$/.test(payload.signature)) {
      return {
        ok: false,
        actionName: "actionCompleteAgent402MainnetLiveSigning",
        error: "signature must be hex",
      };
    }
    const result = await completeAgent402MainnetLiveSigning({
      sessionId: payload.sessionId,
      signature: payload.signature,
    });
    return {
      ok: result.ok,
      actionName: "actionCompleteAgent402MainnetLiveSigning",
      result,
    };
  } catch (err) {
    closeAgent402MainnetLivePermission(
      `complete action error: ${err instanceof Error ? err.message : String(err)}`,
    );
    return {
      ok: false,
      actionName: "actionCompleteAgent402MainnetLiveSigning",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function actionGetAgent402MainnetLiveSnapshot(): Promise<
  ReturnType<typeof getAgent402MainnetLiveSnapshot>
> {
  return getAgent402MainnetLiveSnapshot();
}

/** D14.1 — resolve unpaid quote policy (never opens paid execution). */
export async function actionGetUnpaidQuotePolicy(): Promise<UnpaidQuotePolicy> {
  return resolveUnpaidQuotePolicy();
}

/**
 * D14.1 — hire-scoped unpaid quote acquisition.
 * Does not sign, paid-POST, or consume D13.5-B / D13.7-B paid-exec slots.
 * Slim serializable payload only (avoid shipping full coordinator trees).
 */
export async function actionAcquireSelfServiceUnpaidQuote(payload: {
  readonly hireId: string;
  readonly pathKind: ApplicationPathKind;
  readonly phase: ApplicationHireView["phase"];
  readonly selectedProviderKey: string | null;
  readonly userRequest: string;
  readonly inputsDigestSeed?: string;
  readonly payer: `0x${string}`;
  readonly chainId: number;
  readonly walletConnected: boolean;
  readonly boundNetworkReady: boolean;
  readonly forceRefresh?: boolean;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionAcquireSelfServiceUnpaidQuote";
      readonly context: SelfServiceUnpaidQuoteContext;
      readonly binding: SelfServiceQuoteBinding;
      readonly uiState: "quote_ready";
      readonly gateOpen: false;
      readonly paidExecutionAuthorized: false;
      readonly reusedExisting: boolean;
      readonly source: "fixture" | "injected" | "network" | "historical";
      readonly policy: UnpaidQuotePolicy;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionAcquireSelfServiceUnpaidQuote";
      readonly error: string;
      readonly uiState: string;
      readonly gateOpen: false;
      readonly paidExecutionAuthorized: false;
      readonly policy: UnpaidQuotePolicy;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    const result = await acquireSelfServiceUnpaidQuote({
      hireView: {
        applicationHireId: payload.hireId,
        pathKind: payload.pathKind,
        phase: payload.phase,
        selectedProviderKey: payload.selectedProviderKey,
        userRequest: payload.userRequest,
        coordinator: null,
        draftHire: null,
      },
      inputsDigestSeed: payload.inputsDigestSeed,
      payer: getAddress(payload.payer) as `0x${string}`,
      chainId: payload.chainId,
      walletConnected: payload.walletConnected,
      boundNetworkReady: payload.boundNetworkReady,
      forceRefresh: payload.forceRefresh === true,
    });
    if (!result.ok) {
      return {
        ok: false,
        actionName: "actionAcquireSelfServiceUnpaidQuote",
        error: result.error,
        uiState: result.uiState,
        gateOpen: false,
        paidExecutionAuthorized: false,
        policy: result.policy,
      };
    }
    return {
      ok: true,
      actionName: "actionAcquireSelfServiceUnpaidQuote",
      context: result.context,
      binding: result.binding,
      uiState: "quote_ready",
      gateOpen: false,
      paidExecutionAuthorized: false,
      reusedExisting: result.reusedExisting,
      source: result.source,
      policy: result.policy,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionAcquireSelfServiceUnpaidQuote",
      error: err instanceof Error ? err.message : String(err),
      uiState: "quote_failed",
      gateOpen: false,
      paidExecutionAuthorized: false,
      policy: resolveUnpaidQuotePolicy(),
    };
  }
}

export async function actionGetSelfServiceUnpaidQuoteSnapshot(payload: {
  readonly hireId: string;
}): Promise<{
  readonly actionName: "actionGetSelfServiceUnpaidQuoteSnapshot";
  readonly present: boolean;
  readonly binding: SelfServiceQuoteBinding | null;
  readonly context: SelfServiceUnpaidQuoteContext | null;
  readonly fresh: boolean;
  readonly gateOpen: false;
  readonly paidExecutionAuthorized: false;
}> {
  const snap = getSelfServiceUnpaidQuoteSnapshot(payload.hireId);
  return {
    actionName: "actionGetSelfServiceUnpaidQuoteSnapshot",
    ...snap,
  };
}

export async function actionInvalidateSelfServiceUnpaidQuote(payload: {
  readonly hireId: string;
}): Promise<{
  readonly actionName: "actionInvalidateSelfServiceUnpaidQuote";
  readonly ok: true;
}> {
  invalidateSelfServiceUnpaidQuote(payload.hireId);
  return { actionName: "actionInvalidateSelfServiceUnpaidQuote", ok: true };
}

export async function actionMarkSelfServiceUnpaidQuoteConsumed(payload: {
  readonly hireId: string;
}): Promise<{
  readonly actionName: "actionMarkSelfServiceUnpaidQuoteConsumed";
  readonly ok: true;
}> {
  markSelfServiceUnpaidQuoteConsumed(payload.hireId);
  return { actionName: "actionMarkSelfServiceUnpaidQuoteConsumed", ok: true };
}

/** D14.1-B/C — reusable manual payment operational policy (default off). */
export async function actionGetManualPaymentPolicy(): Promise<{
  readonly actionName: "actionGetManualPaymentPolicy";
  readonly policy: ManualPaymentPolicy;
  readonly acceptanceProposal: D141cAcceptancePolicyProposal;
  readonly acceptanceActivation: AcceptanceActivationRecord;
}> {
  return {
    actionName: "actionGetManualPaymentPolicy",
    policy: resolveManualPaymentPolicy(),
    acceptanceProposal: createD141cAcceptancePolicyProposal(),
    acceptanceActivation: readAcceptanceActivation(),
  };
}

/**
 * D14.1-C — activate acceptance after preflight GO (server-side, ≤30min).
 * Does not sign or pay. Isolated-test is unaffected.
 */
export async function actionActivateD141cAcceptance(payload: {
  readonly boundPayer: `0x${string}`;
  readonly authorizedBy: string;
  readonly validityMs?: number;
  readonly preflightGo: true;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionActivateD141cAcceptance";
      readonly activation: AcceptanceActivationRecord;
      readonly policy: ManualPaymentPolicy;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionActivateD141cAcceptance";
      readonly error: string;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    if (payload.preflightGo !== true) {
      return {
        ok: false,
        actionName: "actionActivateD141cAcceptance",
        error: "activation requires preflightGo=true",
      };
    }
    // Force env acceptance for this process when activating.
    if (
      (process.env.AGENTHIRE_MANUAL_PAYMENT_POLICY ?? "off")
        .trim()
        .toLowerCase() !== "acceptance"
    ) {
      process.env.AGENTHIRE_MANUAL_PAYMENT_POLICY = "acceptance";
    }
    const activation = activateD141cAcceptance({
      boundPayer: getAddress(payload.boundPayer) as `0x${string}`,
      authorizedBy: payload.authorizedBy,
      validityMs: payload.validityMs,
      notes: ["activated via actionActivateD141cAcceptance after preflight GO"],
    });
    return {
      ok: true,
      actionName: "actionActivateD141cAcceptance",
      activation,
      policy: resolveManualPaymentPolicy(),
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionActivateD141cAcceptance",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** D14.1-C — mandatory closure to CLOSED/OFF. */
export async function actionCloseD141cAcceptance(payload: {
  readonly reason: string;
}): Promise<{
  readonly actionName: "actionCloseD141cAcceptance";
  readonly activation: AcceptanceActivationRecord;
  readonly policy: ManualPaymentPolicy;
}> {
  const activation = closeD141cAcceptance({ reason: payload.reason });
  process.env.AGENTHIRE_MANUAL_PAYMENT_POLICY = "off";
  process.env.AGENTHIRE_UNPAID_QUOTE_NETWORK = "0";
  return {
    actionName: "actionCloseD141cAcceptance",
    activation,
    policy: resolveManualPaymentPolicy(),
  };
}

export async function actionGetD141cAcceptanceSnapshot(): Promise<{
  readonly actionName: "actionGetD141cAcceptanceSnapshot";
  readonly activation: AcceptanceActivationRecord;
  readonly policy: ManualPaymentPolicy;
  readonly aggregate: ReturnType<typeof readAggregateBudget>;
}> {
  return {
    actionName: "actionGetD141cAcceptanceSnapshot",
    activation: readAcceptanceActivation(),
    policy: resolveManualPaymentPolicy(),
    aggregate: readAggregateBudget(
      join(process.cwd(), "docs/day14/evidence/d141c/durable"),
    ),
  };
}

/**
 * D14.1-B — explicit Confirm Hire → per-hire manual authorization.
 * Does not open live gate. Does not spend. Independent of D13 one-shots.
 */
export async function actionConfirmPerHireManualAuthorization(payload: {
  readonly hireId: string;
  readonly quoteFingerprint: string;
  readonly approvalFingerprint: string;
  readonly payer: `0x${string}`;
  readonly chainId: number;
  readonly amountAtomic: string;
  readonly asset: string;
  readonly recipient: string;
  readonly resourceUrl: string;
  readonly provenance: "simulated" | "historical" | "fresh-real";
  readonly explicitUserApproval: true;
  readonly confirmedExactTerms: true;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionConfirmPerHireManualAuthorization";
      readonly authorization: PerHireManualAuthorization;
      readonly gateOpen: boolean;
      readonly authorizeUiAvailable: boolean;
      readonly liveNetworkPaymentEnabled: boolean;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionConfirmPerHireManualAuthorization";
      readonly error: string;
      readonly gateOpen: false;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    const policy = resolveManualPaymentPolicy();
    const authorization = createPerHireManualAuthorization({
      hireId: payload.hireId,
      quoteFingerprint: payload.quoteFingerprint,
      approvalFingerprint: payload.approvalFingerprint,
      payer: getAddress(payload.payer) as `0x${string}`,
      chainId: payload.chainId,
      amountAtomic: payload.amountAtomic,
      asset: payload.asset,
      recipient: payload.recipient,
      resourceUrl: payload.resourceUrl,
      provenance: payload.provenance,
      policy,
      explicitUserApproval: true,
      confirmedExactTerms: true,
    });
    const live = policy.liveNetworkPaymentEnabled === true;
    return {
      ok: true,
      actionName: "actionConfirmPerHireManualAuthorization",
      authorization,
      gateOpen: live,
      authorizeUiAvailable: policy.authorizeUiAvailable,
      liveNetworkPaymentEnabled: live,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionConfirmPerHireManualAuthorization",
      error: err instanceof Error ? err.message : String(err),
      gateOpen: false,
    };
  }
}

export async function actionGetPerHireManualAuthorization(payload: {
  readonly hireId: string;
}): Promise<{
  readonly actionName: "actionGetPerHireManualAuthorization";
  readonly authorization: PerHireManualAuthorization | null;
}> {
  return {
    actionName: "actionGetPerHireManualAuthorization",
    authorization: getPerHireManualAuthorization(payload.hireId),
  };
}

/**
 * D14.1-B — server harness: create wallet double, ensure quote+auth aligned,
 * run production orchestration. Used by tests / browser controlled journeys.
 */
export async function actionRunControlledSelfServiceOrchestrationWithDouble(payload: {
  readonly hireId: string;
  readonly pathKind: ApplicationPathKind;
  readonly phase: ApplicationHireView["phase"];
  readonly selectedProviderKey: string | null;
  readonly userRequest: string;
  readonly inputsDigestSeed?: string;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionRunControlledSelfServiceOrchestrationWithDouble";
      readonly result: SelfServicePaidOrchestrationResult;
      readonly payer: `0x${string}`;
      readonly usedOfflineDemoShortcut: false;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionRunControlledSelfServiceOrchestrationWithDouble";
      readonly error: string;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    const policy = resolveManualPaymentPolicy();
    if (policy.mode !== "isolated-test") {
      return {
        ok: false,
        actionName: "actionRunControlledSelfServiceOrchestrationWithDouble",
        error: "requires AGENTHIRE_MANUAL_PAYMENT_POLICY=isolated-test",
      };
    }

    const signer = createControlledWalletDouble();
    const payer = signer.address;

    const quote = await acquireSelfServiceUnpaidQuote({
      hireView: {
        applicationHireId: payload.hireId,
        pathKind: payload.pathKind,
        phase: payload.phase,
        selectedProviderKey: payload.selectedProviderKey,
        userRequest: payload.userRequest,
        coordinator: null,
        draftHire: null,
      },
      inputsDigestSeed: payload.inputsDigestSeed,
      payer,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      forceRefresh: true,
    });
    if (!quote.ok) {
      return {
        ok: false,
        actionName: "actionRunControlledSelfServiceOrchestrationWithDouble",
        error: quote.error,
      };
    }

    const authorization = createPerHireManualAuthorization({
      hireId: payload.hireId,
      quoteFingerprint: quote.context.quoteFingerprint,
      approvalFingerprint: quote.context.approvalFingerprint,
      payer,
      chainId: 8453,
      amountAtomic: quote.context.amountAtomic,
      asset: quote.context.wireAsset,
      recipient: quote.context.wirePayTo,
      resourceUrl: quote.context.resourceUrl,
      provenance: quote.context.provenance,
      policy,
      explicitUserApproval: true,
      confirmedExactTerms: true,
    });

    const envelope = getSelfServiceUnpaidQuoteEnvelope(payload.hireId);
    if (!envelope) {
      return {
        ok: false,
        actionName: "actionRunControlledSelfServiceOrchestrationWithDouble",
        error: "envelope missing after quote",
      };
    }

    const result = await runControlledSelfServiceOrchestration({
      hireId: payload.hireId,
      payer,
      context: quote.context,
      envelope,
      policy,
      authorization,
      signer,
      // Hire-scoped evidence under runtime/ so offline validation counters
      // do not collide with interactive isolated-test Authorize sessions.
      evidenceDir: join(
        process.cwd(),
        "docs/day14/evidence/d141b/orchestration/runtime",
        payload.hireId.replace(/[^a-zA-Z0-9_-]/g, "_"),
      ),
    });

    return {
      ok: true,
      actionName: "actionRunControlledSelfServiceOrchestrationWithDouble",
      result,
      payer,
      usedOfflineDemoShortcut: false,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionRunControlledSelfServiceOrchestrationWithDouble",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function actionInvalidatePerHireManualAuthorization(payload: {
  readonly hireId: string;
}): Promise<{
  readonly actionName: "actionInvalidatePerHireManualAuthorization";
  readonly ok: true;
}> {
  invalidatePerHireManualAuthorization(payload.hireId);
  return { actionName: "actionInvalidatePerHireManualAuthorization", ok: true };
}

/**
 * D14.1-C — prepare live self-service signing (activated acceptance only).
 * Returns typed data for PO EIP-1193; agent must not Approve.
 */
export async function actionPrepareSelfServiceLiveSigning(payload: {
  readonly hireId: string;
  readonly payer: `0x${string}`;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionPrepareSelfServiceLiveSigning";
      readonly prep: SelfServiceLivePrepResult;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionPrepareSelfServiceLiveSigning";
      readonly error: string;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    const policy = resolveManualPaymentPolicy();
    try {
      assertLiveManualPaymentArmed(policy);
    } catch (err) {
      return {
        ok: false,
        actionName: "actionPrepareSelfServiceLiveSigning",
        error: err instanceof Error ? err.message : String(err),
      };
    }
    const selfService = isSelfServiceProductMode(policy);
    const quoteSnap = getSelfServiceUnpaidQuoteSnapshot(payload.hireId);
    const envelope = getSelfServiceUnpaidQuoteEnvelope(payload.hireId);
    const authorization = getPerHireManualAuthorization(payload.hireId);
    if (!quoteSnap?.context || !envelope || !authorization) {
      return {
        ok: false,
        actionName: "actionPrepareSelfServiceLiveSigning",
        error: "missing quote context, envelope, or per-hire authorization",
      };
    }
    if (quoteSnap.context.provenance !== "fresh-real") {
      return {
        ok: false,
        actionName: "actionPrepareSelfServiceLiveSigning",
        error: `provenance=${quoteSnap.context.provenance} — live requires fresh-real`,
      };
    }
    const safeHireId = payload.hireId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const prep = await prepareSelfServiceLiveSigning({
      hireId: payload.hireId,
      payer: getAddress(payload.payer) as `0x${string}`,
      context: quoteSnap.context,
      envelope,
      policy,
      authorization,
      evidenceDir: selfService
        ? join(
            process.cwd(),
            "docs/day18/evidence/d185b3/durable/self-service/hires",
            safeHireId,
          )
        : join(process.cwd(), "docs/day14/evidence/d141c/hires", safeHireId),
      // Acceptance uses one shared durable budget. Self-service uses its own.
      ...(selfService
        ? {}
        : {
            limitsEvidenceDir: join(
              process.cwd(),
              "docs/day14/evidence/d141c/durable",
            ),
          }),
    });
    return {
      ok: true,
      actionName: "actionPrepareSelfServiceLiveSigning",
      prep,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionPrepareSelfServiceLiveSigning",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function actionCompleteSelfServiceLiveSigning(payload: {
  readonly sessionId: string;
  readonly signature: `0x${string}`;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionCompleteSelfServiceLiveSigning";
      readonly result: SelfServicePaidOrchestrationResult;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionCompleteSelfServiceLiveSigning";
      readonly error: string;
      readonly result?: SelfServicePaidOrchestrationResult;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    const policy = resolveManualPaymentPolicy();
    if (policy.mode === "isolated-test") {
      return {
        ok: false,
        actionName: "actionCompleteSelfServiceLiveSigning",
        error: "isolated-test must never complete live signing",
      };
    }
    const result = await completeSelfServiceLiveSigning({
      sessionId: payload.sessionId,
      signature: payload.signature,
    });
    if (!result.ok) {
      return {
        ok: false,
        actionName: "actionCompleteSelfServiceLiveSigning",
        error: result.notes.join("; ") || "live orchestration failed",
        result,
      };
    }
    return {
      ok: true,
      actionName: "actionCompleteSelfServiceLiveSigning",
      result,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionCompleteSelfServiceLiveSigning",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** D14.3 — read local-demo spending preferences / policy snapshot. */
export async function actionGetSpendingPreferences(): Promise<{
  readonly actionName: "actionGetSpendingPreferences";
  readonly preferences: SpendingPreferencesRecord;
  readonly engine: ReturnType<
    ReturnType<typeof getSharedPaymentEngine>["getModeState"]
  >;
}> {
  const preferences = readSpendingPreferences();
  const engine = getSharedPaymentEngine();
  if (preferences.policy) {
    engine.bindLocalPolicy(preferences.policy);
  }
  engine.setAuthorizationMode(preferences.authorizationMode);
  return {
    actionName: "actionGetSpendingPreferences",
    preferences,
    engine: engine.getModeState(),
  };
}

/** D14.3 — switch Manual / Autonomous (local demo) authorization mode. */
export async function actionSetPaymentAuthorizationMode(payload: {
  readonly mode: PaymentAuthorizationMode;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionSetPaymentAuthorizationMode";
      readonly preferences: SpendingPreferencesRecord;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionSetPaymentAuthorizationMode";
      readonly error: string;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    if (
      payload.mode !== "manualApproval" &&
      payload.mode !== "delegatedPolicy" &&
      payload.mode !== "eip3009Session"
    ) {
      return {
        ok: false,
        actionName: "actionSetPaymentAuthorizationMode",
        error: "invalid authorization mode",
      };
    }
    const preferences = writeSpendingPreferences({
      authorizationMode: payload.mode,
    });
    getSharedPaymentEngine().setAuthorizationMode(payload.mode);
    if (preferences.policy) {
      getSharedPaymentEngine().bindLocalPolicy(preferences.policy);
    }
    return {
      ok: true,
      actionName: "actionSetPaymentAuthorizationMode",
      preferences,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionSetPaymentAuthorizationMode",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** D15.3-D4D-F — EIP-3009 session product status (no keys). */
export async function actionGetEip3009SessionProduct(): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionGetEip3009SessionProduct";
      readonly record: import("../payment/autonomous/eip3009-session-product-store.ts").Eip3009SessionProductRecord;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionGetEip3009SessionProduct";
      readonly error: string;
    }
> {
  try {
    const { readEip3009SessionProduct } = await import(
      "../payment/autonomous/eip3009-session-product-store.ts"
    );
    return {
      ok: true,
      actionName: "actionGetEip3009SessionProduct",
      record: readEip3009SessionProduct(),
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionGetEip3009SessionProduct",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Draft session scope for selected seller accept — no key generation / funding. */
export async function actionDraftEip3009SessionProduct(): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionDraftEip3009SessionProduct";
      readonly record: import("../payment/autonomous/eip3009-session-product-store.ts").Eip3009SessionProductRecord;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionDraftEip3009SessionProduct";
      readonly error: string;
    }
> {
  try {
    const { draftSelectedSellerSessionProduct } = await import(
      "../payment/autonomous/eip3009-session-product-store.ts"
    );
    return {
      ok: true,
      actionName: "actionDraftEip3009SessionProduct",
      record: draftSelectedSellerSessionProduct(),
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionDraftEip3009SessionProduct",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** D14.3 — bind a local spending policy snapshot into prefs + engine. */
export async function actionBindLocalSpendingPolicy(payload: {
  readonly policy: SpendingPolicyView;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionBindLocalSpendingPolicy";
      readonly preferences: SpendingPreferencesRecord;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionBindLocalSpendingPolicy";
      readonly error: string;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    if (!payload.policy?.policyId || !payload.policy.managerAddress) {
      return {
        ok: false,
        actionName: "actionBindLocalSpendingPolicy",
        error: "policy snapshot incomplete",
      };
    }
    const preferences = writeSpendingPreferences({
      policy: payload.policy,
      authorizationMode: "delegatedPolicy",
      note: "Local demo spending policy bound. Live Mainnet autonomous CLOSED.",
    });
    const engine = getSharedPaymentEngine();
    engine.bindLocalPolicy(payload.policy);
    engine.setAuthorizationMode("delegatedPolicy");
    return {
      ok: true,
      actionName: "actionBindLocalSpendingPolicy",
      preferences,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionBindLocalSpendingPolicy",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** D14.3 — clear local spending policy and return to manual default. */
export async function actionClearLocalSpendingPolicy(): Promise<{
  readonly actionName: "actionClearLocalSpendingPolicy";
  readonly preferences: SpendingPreferencesRecord;
}> {
  const before = readSpendingPreferences();
  const preferences = clearSpendingPreferences();
  const engine = getSharedPaymentEngine();
  engine.clearLocalPolicy();
  engine.setAuthorizationMode("manualApproval");
  appendSpendingActivity({
    kind: "policy_cleared",
    policyId: before.policy?.policyId ?? null,
    hireId: null,
    amountAtomic: null,
    remainingAtomic: null,
    txHash: null,
    errorName: null,
    summary: "Cleared local spending policy — Manual approval restored.",
  });
  return {
    actionName: "actionClearLocalSpendingPolicy",
    preferences,
  };
}

/** D14.3-B — activity feed from durable local records. */
export async function actionGetSpendingActivity(): Promise<{
  readonly actionName: "actionGetSpendingActivity";
  readonly records: SpendingActivityRecord[];
}> {
  return {
    actionName: "actionGetSpendingActivity",
    records: readSpendingActivity(),
  };
}

/** D14.3-B — refresh on-chain policy snapshot into prefs (View). */
export async function actionRefreshLocalSpendingPolicy(): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionRefreshLocalSpendingPolicy";
      readonly preferences: SpendingPreferencesRecord;
      readonly stack: LocalDemoStackSnapshot;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionRefreshLocalSpendingPolicy";
      readonly error: string;
      readonly preferences: SpendingPreferencesRecord;
    }
> {
  try {
    const current = readSpendingPreferences();
    const handles = await ensureLocalDemoRuntime();
    if (!current.policy?.policyId) {
      return {
        ok: false,
        actionName: "actionRefreshLocalSpendingPolicy",
        error: "No spending policy to refresh. Create one first.",
        preferences: current,
      };
    }
    const policy = await refreshLocalDemoPolicy(
      current.policy.policyId as Hex,
    );
    const preferences = writeSpendingPreferences({
      policy,
      authorizationMode: current.authorizationMode,
      note: "Refreshed on-chain local spending policy snapshot.",
    });
    getSharedPaymentEngine().bindLocalPolicy(policy);
    return {
      ok: true,
      actionName: "actionRefreshLocalSpendingPolicy",
      preferences,
      stack: snapshotLocalDemoStack(handles),
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionRefreshLocalSpendingPolicy",
      error: err instanceof Error ? err.message : String(err),
      preferences: readSpendingPreferences(),
    };
  }
}

function parseAtomicUsdc(raw: string, field: string): bigint {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`${field} must be a non-negative integer (atomic USDC, 6 decimals)`);
  }
  return BigInt(trimmed);
}

/** Prefer human USDC (0.002) for product UX; fall back to atomic for harness. */
function resolveUsdcAmount(input: {
  readonly human?: string;
  readonly atomic?: string;
  readonly field: string;
}): bigint {
  if (input.human != null && input.human.trim() !== "") {
    return parseHumanMockUsdc(input.human);
  }
  if (input.atomic != null && input.atomic.trim() !== "") {
    return parseAtomicUsdc(input.atomic, input.field);
  }
  throw new Error(`${input.field} required`);
}

/** D14.3 — ensure local anvil + spending contracts for PO browser QA. */
export async function actionEnsureLocalDemoStack(): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionEnsureLocalDemoStack";
      readonly stack: LocalDemoStackSnapshot;
      readonly note: string;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionEnsureLocalDemoStack";
      readonly error: string;
    }
> {
  try {
    const handles = await ensureLocalDemoRuntime();
    return {
      ok: true,
      actionName: "actionEnsureLocalDemoStack",
      stack: snapshotLocalDemoStack(handles),
      note: "Local anvil stack ready. Foundry Account #0/#1 only — never use a real key.",
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionEnsureLocalDemoStack",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * D14.3 / D14.3-B — create on-chain local spending policy and arm autonomous.
 * Product UX prefers human USDC (maxPerPaymentHuman / aggregateCeilingHuman).
 * Uses anvil Account #0 as owner (server-side local demo). No PO private key.
 */
export async function actionCreateLocalSpendingPolicy(payload: {
  readonly maxPerPaymentAtomic?: string;
  readonly aggregateCeilingAtomic?: string;
  readonly maxPerPaymentHuman?: string;
  readonly aggregateCeilingHuman?: string;
  readonly ttlSeconds?: number;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionCreateLocalSpendingPolicy";
      readonly preferences: SpendingPreferencesRecord;
      readonly stack: LocalDemoStackSnapshot;
      readonly txNote: string;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionCreateLocalSpendingPolicy";
      readonly error: string;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    const maxPer = resolveUsdcAmount({
      human: payload.maxPerPaymentHuman,
      atomic: payload.maxPerPaymentAtomic,
      field: "maxPerPayment",
    });
    const ceiling = resolveUsdcAmount({
      human: payload.aggregateCeilingHuman,
      atomic: payload.aggregateCeilingAtomic,
      field: "aggregateCeiling",
    });
    if (maxPer <= 0n || ceiling <= 0n || maxPer > ceiling) {
      return {
        ok: false,
        actionName: "actionCreateLocalSpendingPolicy",
        error:
          "Require 0 < max per payment ≤ lifetime ceiling (mock USDC).",
      };
    }
    const current = readSpendingPreferences();
    if (current.policy?.active) {
      return {
        ok: false,
        actionName: "actionCreateLocalSpendingPolicy",
        error:
          "An active AgentHire-managed permission already exists for this local demo scope. Creating another would stack delegated authority. Use Replace policy (safe replacement) or revoke first. AgentHire cannot revoke unknown permissions issued outside its registry.",
      };
    }
    const handlesProbe = await ensureLocalDemoRuntime();
    const scope = scopeFromLocalDemoPolicy({
      ownerAddress: handlesProbe.owner,
      network: "local-anvil",
      chainId: handlesProbe.chainId,
      tokenAddress: handlesProbe.token,
      sessionKeyAddress: handlesProbe.delegate,
    });
    const registry = readManagedPermissionRegistry();
    const nowUnix = Math.floor(Date.now() / 1000);
    const pendingId = `pending-create-${nowUnix}`;
    const regCreate = registry.registerCreate({
      id: pendingId,
      scope,
      nowUnix,
      replaceExistingId: null,
    });
    if (!regCreate.ok) {
      writeManagedPermissionRegistry(registry);
      return {
        ok: false,
        actionName: "actionCreateLocalSpendingPolicy",
        error: regCreate.decision.ok
          ? "Overlap blocked"
          : regCreate.decision.message,
      };
    }
    writeManagedPermissionRegistry(registry);

    let handles;
    let confirmed;
    try {
      const created = await createLocalDemoPolicy({
        maxPerPaymentAtomic: maxPer,
        aggregateCeilingAtomic: ceiling,
        ttlSeconds: payload.ttlSeconds ?? 3600,
      });
      handles = created.handles;
      confirmed = enrichLocalDemoPolicyView(created.policy, {
        pendingConfirmation: false,
      });
      const live = readManagedPermissionRegistry();
      live.rebindId({
        fromId: pendingId,
        toId: confirmed.policyId,
        nowUnix: Math.floor(Date.now() / 1000),
      });
      const confirm = live.confirmActive({
        id: confirmed.policyId,
        nowUnix: Math.floor(Date.now() / 1000),
        verified: true,
      });
      if (!confirm.ok) {
        live.abortPending({
          id: confirmed.policyId,
          nowUnix: Math.floor(Date.now() / 1000),
          reason: confirm.reason,
        });
        writeManagedPermissionRegistry(live);
        return {
          ok: false,
          actionName: "actionCreateLocalSpendingPolicy",
          error: `Permission created on-chain but could not be confirmed active (${confirm.reason}). Prior managed state preserved where applicable.`,
        };
      }
      writeManagedPermissionRegistry(live);
    } catch (err) {
      const live = readManagedPermissionRegistry();
      live.abortPending({
        id: pendingId,
        nowUnix: Math.floor(Date.now() / 1000),
        reason: err instanceof Error ? err.message : String(err),
      });
      writeManagedPermissionRegistry(live);
      throw err;
    }

    const preferences = writeSpendingPreferences({
      policy: confirmed,
      authorizationMode: "delegatedPolicy",
      note: "Local demo lifetime-aggregate policy created on anvil. Live Mainnet autonomous CLOSED. Not a MetaMask periodic parent.",
    });
    const engine = getSharedPaymentEngine();
    engine.bindLocalPolicy(confirmed);
    engine.setAuthorizationMode("delegatedPolicy");
    appendSpendingActivity({
      kind: "policy_created",
      policyId: confirmed.policyId,
      hireId: null,
      amountAtomic: null,
      remainingAtomic: confirmed.remainingAtomic,
      txHash: null,
      errorName: null,
      summary: `Created lifetime-local-demo policy — per payment max ${formatMockUsdcAtomic(confirmed.maxPerPaymentAtomic)} / lifetime ceiling ${formatMockUsdcAtomic(confirmed.aggregateCeilingAtomic)} on local demo network.`,
    });
    return {
      ok: true,
      actionName: "actionCreateLocalSpendingPolicy",
      preferences,
      stack: snapshotLocalDemoStack(handles),
      txNote: `Local demo create · policy ${confirmed.policyId.slice(0, 10)}…`,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionCreateLocalSpendingPolicy",
      error: humanizeSpendingError(
        undefined,
        err instanceof Error ? err.message : String(err),
      ),
    };
  }
}

/**
 * D14.3 / D14.3-B — replace budget by revoking previous active policy + create.
 * Ordinary product UI path — no terminal between steps.
 */
export async function actionUpdateLocalSpendingBudget(payload: {
  readonly maxPerPaymentAtomic?: string;
  readonly aggregateCeilingAtomic?: string;
  readonly maxPerPaymentHuman?: string;
  readonly aggregateCeilingHuman?: string;
  readonly ttlSeconds?: number;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionUpdateLocalSpendingBudget";
      readonly preferences: SpendingPreferencesRecord;
      readonly revokedPrevious: boolean;
      readonly stack: LocalDemoStackSnapshot;
      readonly txNote: string;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionUpdateLocalSpendingBudget";
      readonly error: string;
    }
> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    const maxPer = resolveUsdcAmount({
      human: payload.maxPerPaymentHuman,
      atomic: payload.maxPerPaymentAtomic,
      field: "maxPerPayment",
    });
    const ceiling = resolveUsdcAmount({
      human: payload.aggregateCeilingHuman,
      atomic: payload.aggregateCeilingAtomic,
      field: "aggregateCeiling",
    });
    if (maxPer <= 0n || ceiling <= 0n || maxPer > ceiling) {
      return {
        ok: false,
        actionName: "actionUpdateLocalSpendingBudget",
        error:
          "Require 0 < max per payment ≤ lifetime ceiling (mock USDC).",
      };
    }
    const current = readSpendingPreferences();
    const previousId = (current.policy?.policyId as Hex | undefined) ?? null;
    if (!previousId || !current.policy?.active) {
      return {
        ok: false,
        actionName: "actionUpdateLocalSpendingBudget",
        error:
          "No active managed permission to replace. Create a policy first, or revoke stale state and create again.",
      };
    }

    const handlesProbe = await ensureLocalDemoRuntime();
    const scope = scopeFromLocalDemoPolicy({
      ownerAddress: handlesProbe.owner,
      network: "local-anvil",
      chainId: handlesProbe.chainId,
      tokenAddress: handlesProbe.token,
      sessionKeyAddress: handlesProbe.delegate,
    });
    const registry = readManagedPermissionRegistry();
    const nowUnix = Math.floor(Date.now() / 1000);
    // Ensure existing is tracked so replacement assessment works after process restart.
    if (!registry.get(previousId) && current.policy.active) {
      const seeded = registry.registerCreate({
        id: previousId,
        scope,
        nowUnix,
        replaceExistingId: null,
      });
      if (seeded.ok) {
        registry.confirmActive({
          id: previousId,
          nowUnix,
          verified: true,
        });
      }
    }
    const pendingId = `pending-replace-${nowUnix}`;
    const assessed = registry.registerCreate({
      id: pendingId,
      scope,
      nowUnix,
      replaceExistingId: previousId,
    });
    if (!assessed.ok) {
      writeManagedPermissionRegistry(registry);
      return {
        ok: false,
        actionName: "actionUpdateLocalSpendingBudget",
        error: assessed.decision.ok
          ? "Replacement blocked"
          : assessed.decision.message,
      };
    }
    writeManagedPermissionRegistry(registry);

    let handles;
    let policy;
    let revokedPrevious = false;
    try {
      const updated = await updateLocalDemoBudget({
        previousPolicyId: previousId,
        maxPerPaymentAtomic: maxPer,
        aggregateCeilingAtomic: ceiling,
        ttlSeconds: payload.ttlSeconds ?? 3600,
      });
      handles = updated.handles;
      revokedPrevious = updated.revokedPrevious;
      policy = enrichLocalDemoPolicyView(updated.policy, {
        pendingConfirmation: false,
      });
      const live = readManagedPermissionRegistry();
      live.rebindId({
        fromId: pendingId,
        toId: policy.policyId,
        nowUnix: Math.floor(Date.now() / 1000),
      });
      const confirm = live.confirmActive({
        id: policy.policyId,
        nowUnix: Math.floor(Date.now() / 1000),
        verified: Boolean(policy.active),
      });
      if (!confirm.ok) {
        live.abortPending({
          id: policy.policyId,
          nowUnix: Math.floor(Date.now() / 1000),
          reason: confirm.reason,
        });
        writeManagedPermissionRegistry(live);
        return {
          ok: false,
          actionName: "actionUpdateLocalSpendingBudget",
          error: `Replacement on-chain step finished but verification failed (${confirm.reason}). Prior permission preserved in the managed registry when possible.`,
        };
      }
      writeManagedPermissionRegistry(live);
    } catch (err) {
      const live = readManagedPermissionRegistry();
      live.abortPending({
        id: pendingId,
        nowUnix: Math.floor(Date.now() / 1000),
        reason: err instanceof Error ? err.message : String(err),
      });
      writeManagedPermissionRegistry(live);
      throw err;
    }

    const preferences = writeSpendingPreferences({
      policy,
      authorizationMode: "delegatedPolicy",
      note: "Local demo lifetime budget replaced via safe replacement (new on-chain policy). Live Mainnet CLOSED. Budget increase is not an independent stacked parent.",
    });
    const engine = getSharedPaymentEngine();
    engine.bindLocalPolicy(policy);
    engine.setAuthorizationMode("delegatedPolicy");
    appendSpendingActivity({
      kind: "policy_replaced",
      policyId: policy.policyId,
      hireId: null,
      amountAtomic: null,
      remainingAtomic: policy.remainingAtomic,
      txHash: null,
      errorName: null,
      summary: revokedPrevious
        ? `Safe replacement — previous revoked; new per payment max ${formatMockUsdcAtomic(policy.maxPerPaymentAtomic)} / lifetime ceiling ${formatMockUsdcAtomic(policy.aggregateCeilingAtomic)}.`
        : `Safe replacement — per payment max ${formatMockUsdcAtomic(policy.maxPerPaymentAtomic)} / lifetime ceiling ${formatMockUsdcAtomic(policy.aggregateCeilingAtomic)}.`,
    });
    return {
      ok: true,
      actionName: "actionUpdateLocalSpendingBudget",
      preferences,
      revokedPrevious,
      stack: snapshotLocalDemoStack(handles),
      txNote: `Local demo replace · policy ${policy.policyId.slice(0, 10)}…`,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionUpdateLocalSpendingBudget",
      error: humanizeSpendingError(
        undefined,
        err instanceof Error ? err.message : String(err),
      ),
    };
  }
}

/** D14.3 — revoke active local policy on-chain; subsequent autonomous settles reject. */
export async function actionRevokeLocalSpendingPolicy(): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionRevokeLocalSpendingPolicy";
      readonly preferences: SpendingPreferencesRecord;
      readonly txHash: string;
      readonly txNote: string;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionRevokeLocalSpendingPolicy";
      readonly error: string;
    }
> {
  try {
    const current = readSpendingPreferences();
    if (!current.policy?.policyId) {
      return {
        ok: false,
        actionName: "actionRevokeLocalSpendingPolicy",
        error: "No spending policy to revoke. Create one first.",
      };
    }
    const policyId = current.policy.policyId as Hex;
    // Pending confirmation until on-chain verify succeeds.
    const pendingPolicy = enrichLocalDemoPolicyView(current.policy, {
      pendingConfirmation: true,
    });
    writeSpendingPreferences({
      policy: pendingPolicy,
      authorizationMode: "delegatedPolicy",
      note: "Revocation pending confirmation on local anvil.",
    });

    let policy;
    let txHash: string;
    try {
      const revoked = await revokeLocalDemoPolicy(policyId);
      policy = enrichLocalDemoPolicyView(revoked.policy, {
        pendingConfirmation: false,
      });
      txHash = revoked.txHash;
      if (policy.active) {
        writeSpendingPreferences({
          policy: enrichLocalDemoPolicyView(current.policy, {
            pendingConfirmation: false,
          }),
          authorizationMode: "delegatedPolicy",
          note: "Revocation did not verify inactive on-chain; prior policy preserved.",
        });
        return {
          ok: false,
          actionName: "actionRevokeLocalSpendingPolicy",
          error:
            "Revocation transaction did not verify as inactive on-chain. Policy not marked Revoked.",
        };
      }
    } catch (err) {
      writeSpendingPreferences({
        policy: enrichLocalDemoPolicyView(current.policy, {
          pendingConfirmation: false,
        }),
        authorizationMode: "delegatedPolicy",
        note: "Revocation failed; prior policy preserved.",
      });
      throw err;
    }

    const registry = readManagedPermissionRegistry();
    registry.markRevoked({
      id: policy.policyId,
      nowUnix: Math.floor(Date.now() / 1000),
      verified: true,
    });
    writeManagedPermissionRegistry(registry);

    const preferences = writeSpendingPreferences({
      policy,
      authorizationMode: "delegatedPolicy",
      note: "Local demo policy revoked on-chain after verified confirmation. Settled payments are not reversed. Framework may allow privileged re-enable — not promised irrevocable.",
    });
    const engine = getSharedPaymentEngine();
    engine.bindLocalPolicy(policy);
    engine.setAuthorizationMode("delegatedPolicy");
    appendSpendingActivity({
      kind: "policy_revoked",
      policyId: policy.policyId,
      hireId: null,
      amountAtomic: null,
      remainingAtomic: policy.remainingAtomic,
      txHash,
      errorName: null,
      summary: `Revoked local-demo policy after verified confirmation — future autonomous settles under this policy must reject; settled payments are not reversed.`,
    });
    return {
      ok: true,
      actionName: "actionRevokeLocalSpendingPolicy",
      preferences,
      txHash,
      txNote: `Local demo revoke · tx ${txHash.slice(0, 12)}…`,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionRevokeLocalSpendingPolicy",
      error: humanizeSpendingError(
        undefined,
        err instanceof Error ? err.message : String(err),
      ),
    };
  }
}

/**
 * Local hire payment under the selected periodic ERC-7710 permission.
 * Option B stays closed. This is mock USDC on the lab anvil, not a public network.
 */
async function settleHireUnderPeriodicPermission(input: {
  readonly hireId: string;
  readonly amountAtomic: bigint;
  readonly preferences: SpendingPreferencesRecord;
  readonly permission: PeriodicProductPermissionRecord;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionSettleAutonomousLocalHire";
      readonly preferences: SpendingPreferencesRecord;
      readonly hireId: string;
      readonly txHash: string;
      readonly remainingAfter: string;
      readonly amountAtomic: string;
      readonly label: string;
      readonly humanError: null;
      readonly txNote: string;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionSettleAutonomousLocalHire";
      readonly preferences: SpendingPreferencesRecord;
      readonly hireId: string;
      readonly errorName: string;
      readonly error: string;
      readonly humanError: string;
      readonly remainingAfter: string | null;
    }
> {
  const current = selectFundablePeriodicPermission(
    listPeriodicProductPermissions(),
  );
  if (!current || current.id !== input.permission.id) {
    return {
      ok: false,
      actionName: "actionSettleAutonomousLocalHire",
      preferences: input.preferences,
      hireId: input.hireId,
      errorName: "PolicyMissing",
      error: "periodic spending permission missing",
      humanError: humanizeSpendingError("PolicyMissing"),
      remainingAfter: null,
    };
  }
  let perPaymentMax: bigint;
  try {
    perPaymentMax = BigInt(current.perPaymentMaxAtomic);
  } catch {
    return {
      ok: false,
      actionName: "actionSettleAutonomousLocalHire",
      preferences: input.preferences,
      hireId: input.hireId,
      errorName: "AmountInvalid",
      error: "invalid per-payment maximum",
      humanError: humanizeSpendingError("AmountInvalid"),
      remainingAfter: current.remainingAtomic,
    };
  }
  if (input.amountAtomic > perPaymentMax) {
    const humanError = humanizeSpendingError("PerPaymentExceeded");
    appendSpendingActivity({
      kind: "autonomous_rejected",
      policyId: current.id,
      hireId: input.hireId,
      amountAtomic: input.amountAtomic.toString(),
      remainingAtomic: current.remainingAtomic,
      txHash: null,
      errorName: "PerPaymentExceeded",
      summary: humanError,
    });
    return {
      ok: false,
      actionName: "actionSettleAutonomousLocalHire",
      preferences: input.preferences,
      hireId: input.hireId,
      errorName: "PerPaymentExceeded",
      error: "PER_PAYMENT_CEILING_EXCEEDED",
      humanError,
      remainingAfter: current.remainingAtomic,
    };
  }
  if (
    current.remainingAvailability === "verified" &&
    input.amountAtomic > BigInt(current.remainingAtomic ?? "0")
  ) {
    const humanError = humanizeSpendingError("AggregateCeilingExceeded");
    appendSpendingActivity({
      kind: "autonomous_rejected",
      policyId: current.id,
      hireId: input.hireId,
      amountAtomic: input.amountAtomic.toString(),
      remainingAtomic: current.remainingAtomic,
      txHash: null,
      errorName: "AggregateCeilingExceeded",
      summary: humanError,
    });
    return {
      ok: false,
      actionName: "actionSettleAutonomousLocalHire",
      preferences: input.preferences,
      hireId: input.hireId,
      errorName: "AggregateCeilingExceeded",
      error: "period allowance exceeded",
      humanError,
      remainingAfter: current.remainingAtomic,
    };
  }

  const settled = await executeLabHireWithSelectedPeriodic({
    permissionId: current.id,
    amountAtomic: input.amountAtomic,
    acknowledgeGateClosed: true,
    hireId: input.hireId,
  });
  if (!settled.ok) {
    const errorName =
      settled.error === "PER_PAYMENT_CEILING_EXCEEDED"
        ? "PerPaymentExceeded"
        : "RedeemFailed";
    const humanError = humanizeSpendingError(errorName, settled.error);
    appendSpendingActivity({
      kind: "autonomous_rejected",
      policyId: current.id,
      hireId: input.hireId,
      amountAtomic: input.amountAtomic.toString(),
      remainingAtomic: settled.permission?.remainingAtomic ?? current.remainingAtomic,
      txHash: null,
      errorName,
      summary: humanError,
    });
    return {
      ok: false,
      actionName: "actionSettleAutonomousLocalHire",
      preferences: input.preferences,
      hireId: input.hireId,
      errorName,
      error: settled.error,
      humanError,
      remainingAfter:
        settled.permission?.remainingAtomic ?? current.remainingAtomic,
    };
  }

  const txHash = settled.hire.settle.txHash;
  const remainingAfter = settled.permission.remainingAtomic ?? "0";
  appendSpendingActivity({
    kind: "autonomous_settled",
    policyId: settled.permission.id,
    hireId: input.hireId,
    amountAtomic: input.amountAtomic.toString(),
    remainingAtomic: remainingAfter,
    txHash,
    errorName: null,
    summary: `Settled ${formatMockUsdcAtomic(input.amountAtomic)} under periodic spending permission for hire ${input.hireId}.`,
  });
  return {
    ok: true,
    actionName: "actionSettleAutonomousLocalHire",
    preferences: input.preferences,
    hireId: input.hireId,
    txHash,
    remainingAfter,
    amountAtomic: input.amountAtomic.toString(),
    label: "Local demo — periodic spending permission",
    humanError: null,
    txNote: `Local Anvil periodic permission tx ${txHash} (not BaseScan)`,
  };
}

/**
 * D14.3-B — settle an eligible hire under the local spending policy (no owner sig).
 * Used by normal Discover/Hire when Autonomous mode is armed — not a demo button.
 * An active periodic permission funds the hire when no usable lifetime policy exists.
 * Live Mainnet / Agent402 autonomous remains CLOSED / unverified.
 */
export async function actionSettleAutonomousLocalHire(payload?: {
  readonly amountAtomic?: string;
  readonly amountHuman?: string;
  readonly hireId?: string;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionSettleAutonomousLocalHire";
      readonly preferences: SpendingPreferencesRecord;
      readonly hireId: string;
      readonly txHash: string;
      readonly remainingAfter: string;
      readonly amountAtomic: string;
      readonly label: string;
      readonly humanError: null;
      readonly txNote: string;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionSettleAutonomousLocalHire";
      readonly preferences: SpendingPreferencesRecord;
      readonly hireId: string;
      readonly errorName: string;
      readonly error: string;
      readonly humanError: string;
      readonly remainingAfter: string | null;
    }
> {
  const hireId =
    payload?.hireId?.trim() ||
    `hire-local-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
  try {
    assertNoLiveQueryOverrides(
      (payload ?? {}) as unknown as Record<string, unknown>,
    );
    const amountAtomic = resolveUsdcAmount({
      human: payload?.amountHuman,
      atomic: payload?.amountAtomic ?? "1000",
      field: "amount",
    });
    const preferencesBefore = readSpendingPreferences();
    if (preferencesBefore.authorizationMode !== "delegatedPolicy") {
      return {
        ok: false,
        actionName: "actionSettleAutonomousLocalHire",
        preferences: preferencesBefore,
        hireId,
        errorName: "ModeIsolation",
        error: "engine mode is manualApproval",
        humanError: humanizeSpendingError("ModeIsolation"),
        remainingAfter: preferencesBefore.policy?.remainingAtomic ?? null,
      };
    }
    // D15.3-D4B: prefer selected periodic ERC-7710 lab permission over lifetime
    // local-demo when both are usable, so Spending Policies selection is honored.
    const { resolveAutonomousLocalFunder } = await import(
      "../payment/autonomous/autonomous-local-funder.ts"
    );
    const funder = resolveAutonomousLocalFunder({
      lifetimePolicy: preferencesBefore.policy,
      periodicStore: listPeriodicProductPermissions(),
    });
    if (funder.kind === "periodic-erc7710-lab") {
      return await settleHireUnderPeriodicPermission({
        hireId,
        amountAtomic,
        preferences: preferencesBefore,
        permission: funder.permission,
      });
    }
    const handles = await ensureLocalDemoRuntime();
    if (funder.kind === "none" || !preferencesBefore.policy) {
      return {
        ok: false,
        actionName: "actionSettleAutonomousLocalHire",
        preferences: preferencesBefore,
        hireId,
        errorName: "PolicyMissing",
        error: "no spending policy bound",
        humanError: humanizeSpendingError("PolicyMissing"),
        remainingAfter: null,
      };
    }
    const engine = getSharedPaymentEngine();
    engine.bindLocalPolicy(preferencesBefore.policy);
    engine.setAuthorizationMode("delegatedPolicy");
    const result = await engine.execute(
      {
        mode: "delegatedPolicy",
        hireId,
        amountAtomic,
      },
      handles,
    );
    if (!result.ok) {
      let preferences = preferencesBefore;
      if (preferencesBefore.policy?.policyId) {
        try {
          const refreshed = await refreshLocalDemoPolicy(
            preferencesBefore.policy.policyId as Hex,
          );
          preferences = writeSpendingPreferences({
            policy: refreshed,
            authorizationMode: "delegatedPolicy",
          });
          engine.bindLocalPolicy(refreshed);
        } catch {
          /* keep prior snapshot */
        }
      }
      const humanError = humanizeSpendingError(result.errorName, result.reason);
      appendSpendingActivity({
        kind: "autonomous_rejected",
        policyId: preferences.policy?.policyId ?? null,
        hireId,
        amountAtomic: amountAtomic.toString(),
        remainingAtomic: result.remainingAfter,
        txHash: null,
        errorName: result.errorName,
        summary: humanError,
      });
      return {
        ok: false,
        actionName: "actionSettleAutonomousLocalHire",
        preferences,
        hireId,
        errorName: result.errorName,
        error: result.reason,
        humanError,
        remainingAfter: result.remainingAfter,
      };
    }
    const refreshed = preferencesBefore.policy
      ? await refreshLocalDemoPolicy(preferencesBefore.policy.policyId as Hex)
      : null;
    const preferences = writeSpendingPreferences({
      policy: refreshed,
      authorizationMode: "delegatedPolicy",
      note: "Local autonomous settle via normal hire — no owner per-hire signature. Live CLOSED.",
    });
    if (refreshed) engine.bindLocalPolicy(refreshed);
    const txHash = result.txHash ?? "";
    appendSpendingActivity({
      kind: "autonomous_settled",
      policyId: refreshed?.policyId ?? preferencesBefore.policy.policyId,
      hireId,
      amountAtomic: amountAtomic.toString(),
      remainingAtomic: result.remainingAfter ?? null,
      txHash,
      errorName: null,
      summary: `Settled ${formatMockUsdcAtomic(amountAtomic)} under local spending policy for hire ${hireId}.`,
    });
    return {
      ok: true,
      actionName: "actionSettleAutonomousLocalHire",
      preferences,
      hireId,
      txHash,
      remainingAfter: result.remainingAfter ?? "0",
      amountAtomic: amountAtomic.toString(),
      label: result.label,
      humanError: null,
      txNote: `Local Anvil redeem tx ${txHash} (not BaseScan)`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      actionName: "actionSettleAutonomousLocalHire",
      preferences: readSpendingPreferences(),
      hireId,
      errorName: "RedeemFailed",
      error: message,
      humanError: humanizeSpendingError("RedeemFailed", message),
      remainingAfter: null,
    };
  }
}

/**
 * @deprecated D14.3-B — prefer actionSettleAutonomousLocalHire from Hire.
 * Kept for harness compatibility; forwards to the product settle action.
 */
export async function actionDemoAutonomousHire(payload?: {
  readonly amountAtomic?: string;
  readonly hireId?: string;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionDemoAutonomousHire";
      readonly preferences: SpendingPreferencesRecord;
      readonly hireId: string;
      readonly txHash: string;
      readonly remainingAfter: string;
      readonly label: string;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionDemoAutonomousHire";
      readonly preferences: SpendingPreferencesRecord;
      readonly hireId: string;
      readonly errorName: string;
      readonly error: string;
      readonly remainingAfter: string | null;
    }
> {
  const settled = await actionSettleAutonomousLocalHire(payload);
  if (settled.ok) {
    return {
      ok: true,
      actionName: "actionDemoAutonomousHire",
      preferences: settled.preferences,
      hireId: settled.hireId,
      txHash: settled.txHash,
      remainingAfter: settled.remainingAfter,
      label: settled.label,
    };
  }
  return {
    ok: false,
    actionName: "actionDemoAutonomousHire",
    preferences: settled.preferences,
    hireId: settled.hireId,
    errorName: settled.errorName,
    error: settled.humanError || settled.error,
    remainingAfter: settled.remainingAfter,
  };
}

/* ——— D15.3-C2 periodic ERC-7710 lab product actions (LOCAL ANVIL ONLY) ——— */


export async function actionGetPeriodicCreateReview(payload?: {
  readonly periodAmountHuman?: string;
  readonly periodDurationSeconds?: number;
  readonly perPaymentHuman?: string;
  readonly ttlSeconds?: number;
}) {
  const periodAmount = payload?.periodAmountHuman
    ? parseHumanMockUsdc(payload.periodAmountHuman)
    : undefined;
  const perPayment = payload?.perPaymentHuman
    ? parseHumanMockUsdc(payload.perPaymentHuman)
    : undefined;
  return {
    actionName: "actionGetPeriodicCreateReview" as const,
    review: buildPeriodicCreateReview({
      periodAmountAtomic: periodAmount ?? undefined,
      periodDurationSeconds: payload?.periodDurationSeconds,
      perPaymentMaxAtomic: perPayment ?? undefined,
      ttlSeconds: payload?.ttlSeconds,
    }),
    optionBGate: getOptionBGateState(),
    concurrencyNote: periodicConcurrencyNote(),
  };
}

export async function actionListPeriodicPermissions() {
  return {
    actionName: "actionListPeriodicPermissions" as const,
    store: listPeriodicProductPermissions(),
    optionBGate: getOptionBGateState(),
  };
}

export async function actionCreatePeriodicPermission(payload?: {
  readonly periodAmountHuman?: string;
  readonly periodDurationSeconds?: number;
  readonly perPaymentHuman?: string;
  readonly ttlSeconds?: number;
  readonly replaceExistingId?: string | null;
}) {
  try {
    const periodAmount = payload?.periodAmountHuman
      ? parseHumanMockUsdc(payload.periodAmountHuman)
      : undefined;
    const perPayment = payload?.perPaymentHuman
      ? parseHumanMockUsdc(payload.perPaymentHuman)
      : undefined;
    if (payload?.periodAmountHuman && periodAmount === null) {
      return {
        ok: false as const,
        actionName: "actionCreatePeriodicPermission" as const,
        error: "Invalid period allowance",
      };
    }
    if (payload?.perPaymentHuman && perPayment === null) {
      return {
        ok: false as const,
        actionName: "actionCreatePeriodicPermission" as const,
        error: "Invalid per-payment maximum",
      };
    }
    const result = await createPeriodicProductPermission({
      periodAmountAtomic: periodAmount ?? undefined,
      periodDurationSeconds: payload?.periodDurationSeconds,
      perPaymentMaxAtomic: perPayment ?? undefined,
      ttlSeconds: payload?.ttlSeconds,
      replaceExistingId: payload?.replaceExistingId ?? null,
    });
    if (!result.ok) {
      return {
        ok: false as const,
        actionName: "actionCreatePeriodicPermission" as const,
        error: result.error,
      };
    }
    return {
      ok: true as const,
      actionName: "actionCreatePeriodicPermission" as const,
      permission: result.permission,
      reviewLines: result.reviewLines,
      authorization: result.authorization,
      store: listPeriodicProductPermissions(),
    };
  } catch (err) {
    return {
      ok: false as const,
      actionName: "actionCreatePeriodicPermission" as const,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function actionRefreshPeriodicPermission(payload: {
  readonly permissionId: string;
}) {
  const result = await refreshPeriodicProductPermission(payload.permissionId);
  if (!result.ok) {
    return {
      ok: false as const,
      actionName: "actionRefreshPeriodicPermission" as const,
      error: result.error,
      store: listPeriodicProductPermissions(),
    };
  }
  return {
    ok: true as const,
    actionName: "actionRefreshPeriodicPermission" as const,
    permission: result.permission,
    store: listPeriodicProductPermissions(),
  };
}

export async function actionRevokePeriodicPermission(payload: {
  readonly permissionId: string;
}) {
  const result = await revokePeriodicProductPermission(payload.permissionId);
  if (!result.ok) {
    return {
      ok: false as const,
      actionName: "actionRevokePeriodicPermission" as const,
      error: result.error,
      permission: result.permission,
      store: listPeriodicProductPermissions(),
    };
  }
  return {
    ok: true as const,
    actionName: "actionRevokePeriodicPermission" as const,
    permission: result.permission,
    txHash: result.txHash,
    mode: result.mode,
    store: listPeriodicProductPermissions(),
  };
}

export async function actionReplacePeriodicPermission(payload: {
  readonly existingId: string;
  readonly periodAmountHuman?: string;
  readonly periodDurationSeconds?: number;
  readonly perPaymentHuman?: string;
  readonly ttlSeconds?: number;
}) {
  const periodAmount = payload.periodAmountHuman
    ? parseHumanMockUsdc(payload.periodAmountHuman)
    : undefined;
  const perPayment = payload.perPaymentHuman
    ? parseHumanMockUsdc(payload.perPaymentHuman)
    : undefined;
  const result = await replacePeriodicProductPermission({
    existingId: payload.existingId,
    periodAmountAtomic: periodAmount ?? undefined,
    periodDurationSeconds: payload.periodDurationSeconds,
    perPaymentMaxAtomic: perPayment ?? undefined,
    ttlSeconds: payload.ttlSeconds,
  });
  if (!result.ok) {
    return {
      ok: false as const,
      actionName: "actionReplacePeriodicPermission" as const,
      error: result.error,
      oldRevoked: result.oldRevoked,
      permission: result.permission,
      store: listPeriodicProductPermissions(),
    };
  }
  return {
    ok: true as const,
    actionName: "actionReplacePeriodicPermission" as const,
    permission: result.permission,
    revokedPrevious: result.revokedPrevious,
    store: listPeriodicProductPermissions(),
  };
}

export async function actionSelectPeriodicPermission(payload: {
  readonly permissionId: string | null;
}) {
  const store = selectPeriodicPermission(payload.permissionId);
  return {
    actionName: "actionSelectPeriodicPermission" as const,
    store,
  };
}

/**
 * Developer/local-lab hire only. Normal Hire remains conversation-first.
 * OPTION_B_ERC7710_LAB_GATE.optionBActive stays false.
 */
export async function actionDevLabHireWithPeriodicPermission(payload: {
  readonly permissionId: string;
  readonly amountHuman?: string;
  readonly amountAtomic?: string;
  readonly acknowledgeGateClosed: true;
  readonly unlockDevLab: true;
}) {
  if (!payload.unlockDevLab || !payload.acknowledgeGateClosed) {
    return {
      ok: false as const,
      actionName: "actionDevLabHireWithPeriodicPermission" as const,
      error: "Dev lab hire requires unlockDevLab + acknowledgeGateClosed",
    };
  }
  if (getOptionBGateState().optionBActive) {
    return {
      ok: false as const,
      actionName: "actionDevLabHireWithPeriodicPermission" as const,
      error: "Product Option B gate must remain closed",
    };
  }
  let amount: bigint | null = null;
  if (payload.amountAtomic) {
    try {
      amount = BigInt(payload.amountAtomic);
    } catch {
      amount = null;
    }
  } else if (payload.amountHuman) {
    amount = parseHumanMockUsdc(payload.amountHuman);
  } else {
    amount = 1000n;
  }
  if (amount === null || amount <= 0n) {
    return {
      ok: false as const,
      actionName: "actionDevLabHireWithPeriodicPermission" as const,
      error: "Invalid lab hire amount",
    };
  }
  const result = await executeLabHireWithSelectedPeriodic({
    permissionId: payload.permissionId,
    amountAtomic: amount,
    acknowledgeGateClosed: true,
  });
  if (!result.ok) {
    return {
      ok: false as const,
      actionName: "actionDevLabHireWithPeriodicPermission" as const,
      error: result.error,
      hire: result.hire,
      permission: result.permission,
      store: listPeriodicProductPermissions(),
    };
  }
  return {
    ok: true as const,
    actionName: "actionDevLabHireWithPeriodicPermission" as const,
    hire: result.hire,
    permission: result.permission,
    sellerLabel: result.sellerLabel,
    selectedMatchesPolicies: result.selectedMatchesPolicies,
    store: listPeriodicProductPermissions(),
  };
}

/**
 * D15.3-D4A — Offline Gate 2 permission preview (unsigned).
 * No wallet signature, no public write, no Gate 2B authorization.
 */
export type Gate2PreviewClientSafe = {
  readonly version: string;
  readonly authorized: false;
  readonly lifecycleState: "offline-simulated" | "prepared-unsigned";
  readonly fixtureLabel: string | null;
  readonly chain: {
    readonly chainId: number;
    readonly network: string;
    readonly label: string;
  };
  readonly controllerEoa: `0x${string}`;
  readonly delegatorHybrid: `0x${string}`;
  readonly delegate: `0x${string}`;
  readonly redeemer: `0x${string}`;
  readonly paymentToken: {
    readonly address: `0x${string}`;
    readonly symbol: "USDC";
    readonly decimals: number;
  };
  readonly amounts: {
    readonly maxPerPaymentAtomic: string | null;
    readonly maxPerPaymentUsdc: string | null;
    readonly maxPerPaymentEnforcedOnChain: false;
    readonly maxPerPaymentNote: string;
    readonly aggregatePerPeriodAtomic: string;
    readonly aggregatePerPeriodUsdc: string;
    readonly aggregateEnforcedOnChain: true;
  };
  readonly period: {
    readonly durationSeconds: number;
    readonly resetSemantics: string;
    readonly startUnix: number;
    readonly expiryUnix: number;
    readonly startIsoUtc: string;
    readonly expiryIsoUtc: string;
  };
  readonly payTo: `0x${string}`;
  readonly humanReviewLines: readonly string[];
  readonly signing: {
    readonly method: "eth_signTypedData_v4";
    readonly verifyingContract: `0x${string}`;
    readonly effectOfSignature: string;
  };
  readonly revocation: {
    readonly mechanism: string;
    readonly limitations: readonly string[];
  };
  readonly replay: {
    readonly salt: string;
    readonly delegationHash: string;
  };
};

export type Gate2PreviewActionResult =
  | {
      readonly ok: true;
      readonly actionName: "actionGetGate2OfflinePreview";
      readonly preview: Gate2PreviewClientSafe;
      readonly gate2bAuthorized: false;
      readonly signatureRequested: false;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionGetGate2OfflinePreview";
      readonly error: string;
    };

/**
 * D15.3-D4D-A — Gate 2B authorization package (Prepared — unsigned).
 * Always non-signable while seller payTo / final delegate remain unresolved.
 */
export async function actionGetGate2bAuthorizationPackage(): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionGetGate2bAuthorizationPackage";
      readonly package: {
        readonly authorized: false;
        readonly label: "NOT AUTHORIZED";
        readonly productLabel: string;
        readonly signable: false;
        readonly humanReviewLines: readonly string[];
        readonly unresolvedBlockingFields: readonly string[];
        readonly periodAmountUsdc: string;
        readonly perPaymentPreferenceUsdc: string;
        readonly perPaymentEnforcedOnChain: false;
        readonly controllerEoa: `0x${string}`;
        readonly delegatorHybrid: `0x${string}`;
        readonly proposedDelegate: `0x${string}` | null;
        readonly proposedDelegateStatus: "UNRESOLVED" | "PINNED";
        readonly payTo: `0x${string}` | null;
        readonly payToStatus: "UNRESOLVED" | "PINNED";
        readonly theoreticalLifetimeExposureUsdc: string;
        readonly signableInPrinciple: boolean;
        readonly proposedRedeemers: readonly string[];
      };
      readonly signatureRequested: false;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionGetGate2bAuthorizationPackage";
      readonly error: string;
    }
> {
  try {
    const { buildGate2bAuthorizationPackage, assertGate2bNotSignable } =
      await import(
        "../payment/autonomous/base-sepolia-gate2b-authorization-package.ts"
      );
    const pkg = buildGate2bAuthorizationPackage();
    assertGate2bNotSignable(pkg);
    return {
      ok: true,
      actionName: "actionGetGate2bAuthorizationPackage",
      package: {
        authorized: false,
        label: "NOT AUTHORIZED",
        productLabel: pkg.productLabel,
        signable: false,
        humanReviewLines: pkg.humanReviewLines,
        unresolvedBlockingFields: pkg.unresolvedFields
          .filter((f) => f.blocksSigning)
          .map((f) => f.field),
        periodAmountUsdc: pkg.limits.periodAmountUsdc,
        perPaymentPreferenceUsdc: pkg.limits.perPaymentPreferenceUsdc,
        perPaymentEnforcedOnChain: false,
        controllerEoa: pkg.identities.controllerEoa,
        delegatorHybrid: pkg.identities.delegatorHybrid,
        proposedDelegate: pkg.identities.proposedDelegate,
        proposedDelegateStatus: pkg.identities.proposedDelegateStatus,
        payTo: pkg.identities.payTo,
        payToStatus: pkg.identities.payToStatus,
        theoreticalLifetimeExposureUsdc:
          pkg.limits.theoreticalLifetimeExposureUsdc,
        signableInPrinciple: pkg.signableInPrinciple,
        proposedRedeemers: [...pkg.identities.proposedRedeemers],
      },
      signatureRequested: false,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionGetGate2bAuthorizationPackage",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function actionGetGate2OfflinePreview(payload?: {
  readonly lifecycleState?: "offline-simulated" | "prepared-unsigned";
}): Promise<Gate2PreviewActionResult> {
  try {
    const { buildGate2PermissionPreview } = await import(
      "../payment/autonomous/gate2-permission-preview.ts"
    );
    const preview = buildGate2PermissionPreview({
      lifecycleState: payload?.lifecycleState ?? "offline-simulated",
    });
    if (
      preview.lifecycleState === "signed" ||
      preview.lifecycleState === "active-verified-public"
    ) {
      return {
        ok: false,
        actionName: "actionGetGate2OfflinePreview",
        error:
          "Refusing to surface signed/active states from the offline Gate 2A preview action",
      };
    }
    const clientSafe: Gate2PreviewClientSafe = {
      version: preview.version,
      authorized: false,
      lifecycleState: preview.lifecycleState,
      fixtureLabel: preview.fixtureLabel,
      chain: preview.chain,
      controllerEoa: preview.controllerEoa,
      delegatorHybrid: preview.delegatorHybrid,
      delegate: preview.delegate,
      redeemer: preview.redeemer,
      paymentToken: preview.paymentToken,
      amounts: {
        maxPerPaymentAtomic:
          preview.amounts.maxPerPaymentAtomic?.toString() ?? null,
        maxPerPaymentUsdc: preview.amounts.maxPerPaymentUsdc,
        maxPerPaymentEnforcedOnChain: false,
        maxPerPaymentNote: preview.amounts.maxPerPaymentNote,
        aggregatePerPeriodAtomic:
          preview.amounts.aggregatePerPeriodAtomic.toString(),
        aggregatePerPeriodUsdc: preview.amounts.aggregatePerPeriodUsdc,
        aggregateEnforcedOnChain: true,
      },
      period: preview.period,
      payTo: preview.payTo,
      humanReviewLines: preview.humanReviewLines,
      signing: {
        method: preview.signing.method,
        verifyingContract: preview.signing.verifyingContract,
        effectOfSignature: preview.signing.effectOfSignature,
      },
      revocation: preview.revocation,
      replay: {
        salt: preview.replay.salt,
        delegationHash: preview.replay.delegationHash,
      },
    };
    return {
      ok: true,
      actionName: "actionGetGate2OfflinePreview",
      preview: clientSafe,
      gate2bAuthorized: false,
      signatureRequested: false,
    };
  } catch (err) {
    return {
      ok: false,
      actionName: "actionGetGate2OfflinePreview",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
