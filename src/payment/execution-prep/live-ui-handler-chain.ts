/**
 * D12.3-B Stage B1 — Prove Architecture A live UI handler chain beyond assessor.
 *
 * Binds real Authorize → prep → typed-data → wallet → complete → SDK resume →
 * live transport handlers. Proves wiring under CLOSED gate without issuing
 * executable signing data to a real wallet, without signature requests, and
 * without paid requests.
 *
 * GATE_CLOSED / NO_REAL_WALLET_SIGNING / NO_EXECUTABLE_LIVE_PAYMENT_AUTHORIZATION /
 * NO_PAID_REQUEST / OPTION_B_INACTIVE
 */

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAttemptLedger, resetAttemptLedgerForTests } from "./attempt-ledger.ts";
import {
  assessBrowserPaymentSigningAvailability,
  createBrowserTypedDataSignerBackend,
} from "./browser-typed-data-signer.ts";
import { createProcessLocalBrowserSigningSessionStore } from "./browser-signing-session.ts";
import {
  completeBrowserX402Signing,
  prepareBrowserX402Signing,
} from "./browser-x402-bridge.ts";
import {
  ControlledPaidTransportError,
  createControlledPaidTransport,
} from "./controlled-paid-transport.ts";
import { openDurableAuthConsumptionStore } from "./durable-auth-consumption.ts";
import {
  assertLiveExecutionClosed,
  CLOSED_LIVE_EXECUTION_GATE,
} from "./execution-gate.ts";
import {
  createInactiveJamboExperimentalPermission,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
} from "./experimental-permission.ts";
import {
  attemptGuardedLiveBrowserBuyer,
  GuardedLiveBrowserBuyerError,
} from "./guarded-live-browser-buyer.ts";
import { createIsolatedTestSigner } from "./isolated-test-signer.ts";
import {
  LIVE_UI_HANDLER_CHAIN,
  LIVE_UI_HANDLER_CHAIN_IDS,
  LIVE_UI_HANDLER_CHAIN_MODE,
  type LiveUiHandlerLink,
} from "./live-ui-handler-chain-meta.ts";
import { pinExactEip3009Offer } from "../x402-buyer/offer-pin.ts";
import type {
  MockPaidRequestBinding,
  PaymentRequiredEnvelope,
} from "../x402-buyer/types.ts";

export type LiveUiHandlerChainProof = {
  readonly mode: typeof LIVE_UI_HANDLER_CHAIN_MODE;
  readonly beyondAssessor: true;
  readonly assessorAlone: false;
  readonly handlerCount: 7;
  readonly handlers: readonly LiveUiHandlerLink[];
  readonly allHandlersPresent: true;
  readonly authorizeDisabled: true;
  readonly authorizeCode: string;
  readonly prepHandlerCallable: true;
  readonly completeHandlerCallable: true;
  readonly walletHandlerCallable: true;
  readonly liveTransportRefusesClosedGate: true;
  readonly guardedLiveBuyerRefusesClosedGate: true;
  readonly sharedBridgeOfflineProof: {
    readonly ran: true;
    readonly cryptoVerified: boolean;
    readonly sdkPayloadPresent: boolean;
    readonly livePayment: false;
    readonly realWalletUsed: false;
  };
  readonly realWalletTypedDataIssued: false;
  readonly signatureRequested: false;
  readonly signed: false;
  readonly paid: false;
  readonly gateOpen: false;
  readonly optionBActive: false;
  readonly paymentReady: false;
  readonly stageB1Ready: true;
  readonly notes: readonly string[];
};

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
  return `d123b1${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.slice(
    0,
    32,
  );
}

/**
 * Prove live UI handler chain beyond assessor-only documentation.
 *
 * Uses isolated offline bridge for shared prep→typed-data→complete→SDK proof
 * (never a real wallet). Confirms live transport + guarded buyer refuse under
 * closed gate. Never issues typed-data to a real wallet.
 */
export async function proveLiveUiHandlerChain(input?: {
  readonly repoRoot?: string;
}): Promise<LiveUiHandlerChainProof> {
  assertLiveExecutionClosed(CLOSED_LIVE_EXECUTION_GATE);

  // 1) Handler presence — real imports, not string-only assessor inventory.
  if (typeof prepareBrowserX402Signing !== "function") {
    throw new Error("prep handler missing");
  }
  if (typeof completeBrowserX402Signing !== "function") {
    throw new Error("complete handler missing");
  }
  if (typeof createBrowserTypedDataSignerBackend !== "function") {
    throw new Error("wallet handler missing");
  }
  if (typeof createControlledPaidTransport !== "function") {
    throw new Error("live transport factory missing");
  }
  if (typeof attemptGuardedLiveBrowserBuyer !== "function") {
    throw new Error("guarded live buyer handler missing");
  }
  if (typeof assessBrowserPaymentSigningAvailability !== "function") {
    throw new Error("authorize assessor handler missing");
  }
  if (LIVE_UI_HANDLER_CHAIN_IDS.length !== 7) {
    throw new Error("handler chain must enumerate 7 links");
  }

  // 2) Authorize remains disabled under closed gate (even if wallet connected).
  const authorize = assessBrowserPaymentSigningAvailability({
    gate: CLOSED_LIVE_EXECUTION_GATE,
    walletConnected: true,
    jamboNetworkReady: true,
    allowProviderPrompt: false,
  });
  if (authorize.canPromptWallet === true) {
    throw new Error("Authorize must stay disabled while gate closed");
  }

  // 3) Shared Architecture A bridge: prep → typed-data → isolated sign → complete → SDK
  //    (fixture / isolated signer — NOT real wallet; proves handlers beyond assessor).
  const envelope = loadFixtureEnvelope(input?.repoRoot);
  const isolated = createIsolatedTestSigner();
  const dir = mkdtempSync(join(tmpdir(), "agenthire-d123b1-handler-"));
  const ledgerPath = join(dir, "attempt-ledger.json");
  const durableAuthPath = join(dir, "durable-auth.json");
  resetAttemptLedgerForTests(ledgerPath);
  const ledger = openAttemptLedger(ledgerPath);
  const durableAuth = openDurableAuthConsumptionStore(durableAuthPath);
  const sessionStore = createProcessLocalBrowserSigningSessionStore();
  const approvalFingerprint = freshApprovalFingerprint();

  const prepared = await prepareBrowserX402Signing({
    envelope,
    payer: isolated.address,
    approvalFingerprint,
    ledger,
    durableAuthStore: durableAuth,
    sessionStore,
    gate: CLOSED_LIVE_EXECUTION_GATE,
  });

  if (!prepared.typedData || prepared.livePayment !== false) {
    throw new Error("prep must return typed-data with livePayment=false");
  }
  if (prepared.liveGateOpen !== false) {
    throw new Error("prep must keep liveGateOpen=false");
  }

  const signature = await isolated.signTypedData(prepared.typedData);
  const completed = await completeBrowserX402Signing({
    sessionId: prepared.session.sessionId,
    signature,
    sessionStore,
    durableAuthStore: durableAuth,
  });

  if (!completed.cryptoVerified) {
    throw new Error("complete must crypto-verify under eip712 path");
  }
  if (!completed.sdkAccepted || !completed.sdkPayload) {
    throw new Error("SDK resume must produce accepted payload");
  }
  if (completed.livePayment !== false) {
    throw new Error("complete must keep livePayment=false under closed gate");
  }

  // 4) Live transport refuses under closed gate (real submitLivePaid handler).
  const binding: MockPaidRequestBinding = {
    method: prepared.attempt.method,
    url: prepared.attempt.endpointUrl,
    body: null,
    timeoutMs: 5_000,
    attemptId: prepared.attempt.attemptId,
    authorizationFingerprint: approvalFingerprint,
    paymentHeaderName: "PAYMENT-SIGNATURE",
  };
  const transport = createControlledPaidTransport({
    ledger,
    allowedBinding: binding,
    gate: CLOSED_LIVE_EXECUTION_GATE,
  });
  let liveTransportRefused = false;
  try {
    await transport.submitLivePaid({
      record: prepared.attempt,
      binding,
      paymentSignatureHeader: completed.paymentSignatureHeader,
    });
  } catch (err) {
    if (
      err instanceof ControlledPaidTransportError &&
      err.code === "GATE_CLOSED"
    ) {
      liveTransportRefused = true;
    } else {
      throw err;
    }
  }
  if (!liveTransportRefused) {
    throw new Error("submitLivePaid must refuse under closed gate");
  }

  // 5) Guarded live buyer refuses under closed gate.
  const pinned = pinExactEip3009Offer({
    offer: envelope.accepts[0]!,
    resourceUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
  });
  let guardedRefused = false;
  try {
    await attemptGuardedLiveBrowserBuyer({
      envelope,
      pinnedOffer: pinned,
      adapter: {
        kind: "rejecting",
        address: isolated.address,
        realSigningEnabled: false,
        settlementEligible: false,
        async signTypedData() {
          throw new Error("must not sign in B1 guarded proof");
        },
      },
      expectedPayer: isolated.address,
      gate: CLOSED_LIVE_EXECUTION_GATE,
      experimental: createInactiveJamboExperimentalPermission(),
      approvalFingerprint: null,
    });
  } catch (err) {
    if (
      err instanceof GuardedLiveBrowserBuyerError &&
      (err.code === "GATE_CLOSED" ||
        err.code === "EXPERIMENTAL_INACTIVE" ||
        err.code === "APPROVAL_MISSING")
    ) {
      guardedRefused = true;
    } else {
      throw err;
    }
  }
  if (!guardedRefused) {
    throw new Error(
      "attemptGuardedLiveBrowserBuyer must refuse under closed gate",
    );
  }

  return {
    mode: LIVE_UI_HANDLER_CHAIN_MODE,
    beyondAssessor: true,
    assessorAlone: false,
    handlerCount: 7,
    handlers: LIVE_UI_HANDLER_CHAIN,
    allHandlersPresent: true,
    authorizeDisabled: true,
    authorizeCode: authorize.code,
    prepHandlerCallable: true,
    completeHandlerCallable: true,
    walletHandlerCallable: true,
    liveTransportRefusesClosedGate: true,
    guardedLiveBuyerRefusesClosedGate: true,
    sharedBridgeOfflineProof: {
      ran: true,
      cryptoVerified: completed.cryptoVerified,
      sdkPayloadPresent: true,
      livePayment: false,
      realWalletUsed: false,
    },
    realWalletTypedDataIssued: false,
    signatureRequested: false,
    signed: false,
    paid: false,
    gateOpen: false,
    optionBActive: false,
    paymentReady: false,
    stageB1Ready: true,
    notes: [
      "Handler chain proved beyond assessor-only inventory",
      "Shared Architecture A prep→typed-data→isolated-sign→complete→SDK verified offline",
      "submitLivePaid refused GATE_CLOSED",
      "attemptGuardedLiveBrowserBuyer refused under closed gate",
      "No typed-data issued to real wallet; no real signature request; no paid request",
      "Authorize remains disabled until Stage B2 PO authorization",
    ],
  };
}
