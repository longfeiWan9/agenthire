/**
 * D12.2-B — Next.js server actions for Architecture A browser↔server boundary.
 *
 * Offline fixture path only. Uses isolated ephemeral test signer + injected
 * transport. Never opens CLOSED_LIVE_EXECUTION_GATE. Never accepts
 * query-string live overrides. Production cannot obtain executable live
 * payment signatures while the gate is closed.
 *
 * OFFLINE_ONLY / FIXTURE_ONLY_QUOTE / ISOLATED_TEST_SIGNER_ONLY /
 * INJECTED_OFFLINE_TRANSPORT_ONLY / GATE_CLOSED / NO_LIVE_PAYMENT.
 */

"use server";

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  type BrowserSigningSessionRecord,
  type PreparedBrowserX402Signing,
  type CompletedBrowserX402Signing,
} from "../payment/execution-prep/index.ts";
import {
  pinExactEip3009Offer,
} from "../payment/x402-buyer/index.ts";
import type { PaymentRequiredEnvelope } from "../payment/x402-buyer/types.ts";
import { JAMBO_SEPOLIA_SMOKE_SCOPE } from "../payment/execution-prep/experimental-permission.ts";

const BROWSER_X402_SERVER_ACTION_MODE =
  "D12.2B_NEXT_SERVER_ACTIONS / OFFLINE_FIXTURE / GATE_CLOSED" as const;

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
  return `d122bui${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.slice(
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
    const dir = mkdtempSync(join(tmpdir(), "agenthire-d122b-action-"));
    const ledgerPath = join(dir, "attempt-ledger.json");
    const durableAuthPath = join(dir, "durable-auth.json");

    const result = await runBrowserX402OfflineJourney({
      envelope,
      payer: isolated.address,
      approvalFingerprint: freshApprovalFingerprint(),
      hireId:
        typeof payload.hireId === "string" ? payload.hireId : "hire-d122b-ui",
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
  readonly phase: BrowserSigningSessionRecord["phase"];
  readonly liveGateOpen: false;
  readonly paymentReady: false;
  readonly cryptoPath: true;
} | {
  readonly ok: false;
  readonly mode: typeof BROWSER_X402_SERVER_ACTION_MODE;
  readonly error: string;
};

/**
 * Stage-1 prep via Next server action (process-local continuation).
 * Returns typed-data fingerprint only — never exposes live signing capability.
 */
export async function actionPrepareBrowserX402OfflineSigning(payload: {
  readonly hireId?: string;
  readonly approvalFingerprint?: string;
}): Promise<BrowserX402PrepActionResult> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    const envelope = loadFixtureEnvelope();
    const isolated = createIsolatedTestSigner();
    const dir = mkdtempSync(join(tmpdir(), "agenthire-d122b-prep-"));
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
        payer: isolated.address,
        approvalFingerprint:
          payload.approvalFingerprint ?? freshApprovalFingerprint(),
        hireId: payload.hireId ?? null,
        ledger,
        sessionStore: store,
        durableAuthStore: durableAuth,
        gate: CLOSED_LIVE_EXECUTION_GATE,
      });

    // Hold isolated signer + store on globalThis for same-process complete in
    // controlled harness only (Next server action process). Not durable.
    const harness = globalThis as typeof globalThis & {
      __d122bHarness?: Map<
        string,
        {
          store: ReturnType<typeof createProcessLocalBrowserSigningSessionStore>;
          durableAuth: ReturnType<typeof openDurableAuthConsumptionStore>;
          signer: ReturnType<typeof createIsolatedTestSigner>;
          ledger: ReturnType<typeof openAttemptLedger>;
          attemptId: string;
        }
      >;
    };
    if (!harness.__d122bHarness) harness.__d122bHarness = new Map();
    harness.__d122bHarness.set(prepared.session.sessionId, {
      store,
      durableAuth,
      signer: isolated,
      ledger,
      attemptId: prepared.attempt.attemptId,
    });

    return {
      ok: true,
      mode: BROWSER_X402_SERVER_ACTION_MODE,
      sessionId: prepared.session.sessionId,
      typedDataFingerprint: prepared.typedDataFingerprint,
      phase: prepared.session.phase,
      liveGateOpen: false,
      paymentReady: false,
      cryptoPath: true,
    };
  } catch (err) {
    return {
      ok: false,
      mode: BROWSER_X402_SERVER_ACTION_MODE,
      error: err instanceof Error ? err.message : String(err),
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
  readonly livePayment: false;
} | {
  readonly ok: false;
  readonly mode: typeof BROWSER_X402_SERVER_ACTION_MODE;
  readonly error: string;
};

/**
 * Stage-2 complete via Next server action using the process-local harness map.
 * Signs with the isolated test key bound at prep (not a user wallet).
 */
export async function actionCompleteBrowserX402OfflineSigning(payload: {
  readonly sessionId: string;
}): Promise<BrowserX402CompleteActionResult> {
  try {
    assertNoLiveQueryOverrides(payload as unknown as Record<string, unknown>);
    const harness = globalThis as typeof globalThis & {
      __d122bHarness?: Map<
        string,
        {
          store: ReturnType<typeof createProcessLocalBrowserSigningSessionStore>;
          durableAuth: ReturnType<typeof openDurableAuthConsumptionStore>;
          signer: ReturnType<typeof createIsolatedTestSigner>;
          ledger: ReturnType<typeof openAttemptLedger>;
          attemptId: string;
        }
      >;
    };
    const entry = harness.__d122bHarness?.get(payload.sessionId);
    if (!entry) {
      return {
        ok: false,
        mode: BROWSER_X402_SERVER_ACTION_MODE,
        error:
          "harness session not found in this process (deferred continuation is process-local)",
      };
    }
    const session = entry.store.get(payload.sessionId);
    if (!session.typedData) {
      return {
        ok: false,
        mode: BROWSER_X402_SERVER_ACTION_MODE,
        error: "typed-data missing on harness session",
      };
    }
    const signature = await entry.signer.signTypedData(session.typedData);
    const completed: CompletedBrowserX402Signing =
      await completeBrowserX402Signing({
        sessionId: payload.sessionId,
        signature,
        sessionStore: entry.store,
        durableAuthStore: entry.durableAuth,
        signatureVerification: "eip712-crypto",
      });

    const attempt = entry.ledger
      .list()
      .find((r) => r.attemptId === entry.attemptId);
    if (attempt) {
      await submitBrowserX402OfflineTransport({
        sessionId: payload.sessionId,
        attempt,
        ledger: entry.ledger,
        paymentSignatureHeader: completed.paymentSignatureHeader,
        sessionStore: entry.store,
        gate: CLOSED_LIVE_EXECUTION_GATE,
      });
    }

    return {
      ok: true,
      mode: BROWSER_X402_SERVER_ACTION_MODE,
      sessionId: payload.sessionId,
      cryptoVerified: completed.cryptoVerified,
      phase: entry.store.get(payload.sessionId).phase,
      wirePayTo: completed.wirePayTo,
      wireAsset: completed.wireAsset,
      livePayment: false,
    };
  } catch (err) {
    return {
      ok: false,
      mode: BROWSER_X402_SERVER_ACTION_MODE,
      error: err instanceof Error ? err.message : String(err),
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
