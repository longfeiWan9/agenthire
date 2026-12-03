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
} from "../payment/execution-prep/index.ts";
import {
  pinExactEip3009Offer,
} from "../payment/x402-buyer/index.ts";
import type { PaymentRequiredEnvelope } from "../payment/x402-buyer/types.ts";
import { JAMBO_SEPOLIA_SMOKE_SCOPE } from "../payment/execution-prep/experimental-permission.ts";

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
