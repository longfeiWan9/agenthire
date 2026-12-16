"use server";

/**
 * Day-1 MVP server actions for UI-native EIP-3009 session.
 * Responses are scanned for key-like material before return.
 */

import {
  disableMvpOfflineSession,
  enableMvpOfflineAutonomousSession,
  enableMvpLiveAutonomousSession,
  getMvpPublicSessionView,
  mockFundMvpOfflineSession,
  confirmMvpOnChainFunding,
  activateMvpOfflineSession,
  runMvpOfflineFixtureHire,
  type MvpPublicSessionView,
  type MvpOfflineHireResult,
} from "../payment/autonomous/eip3009-mvp-offline-session.ts";
import {
  rearmMvpLiveFundedSession,
  runMvpLiveAutonomousHire,
  type MvpLiveHireResult,
} from "../payment/autonomous/mvp-live-autonomous-hire.ts";
import { expectedLiveHireQuotePin } from "../payment/autonomous/mvp-live-hire-quote-display.ts";
import { fetchFreshLiveHireQuote } from "../payment/autonomous/mvp-live-hire-quote.ts";
import { writeSpendingPreferences } from "../payment/autonomous/spending-policy-store.ts";
import { parseDurationMinutes } from "../payment/autonomous/mvp-session-duration.ts";
import { scanMvpActionSecrets } from "./mvp-action-secret-scan.ts";

function scanSecrets(payload: unknown): void {
  scanMvpActionSecrets(payload);
}

function wrap<T>(actionName: string, fn: () => T):
  | { readonly ok: true; readonly actionName: string; readonly data: T }
  | { readonly ok: false; readonly actionName: string; readonly error: string } {
  try {
    const data = fn();
    const out = { ok: true as const, actionName, data };
    scanSecrets(out);
    return out;
  } catch (e) {
    const err = {
      ok: false as const,
      actionName,
      error: e instanceof Error ? e.message : String(e),
    };
    scanSecrets(err);
    return err;
  }
}

async function wrapAsync<T>(
  actionName: string,
  fn: () => Promise<T>,
): Promise<
  | { readonly ok: true; readonly actionName: string; readonly data: T }
  | { readonly ok: false; readonly actionName: string; readonly error: string }
> {
  try {
    const data = await fn();
    const out = { ok: true as const, actionName, data };
    scanSecrets(out);
    return out;
  } catch (e) {
    const err = {
      ok: false as const,
      actionName,
      error: e instanceof Error ? e.message : String(e),
    };
    scanSecrets(err);
    return err;
  }
}

export async function actionMvpGetSession(): Promise<
  | { readonly ok: true; readonly actionName: "actionMvpGetSession"; readonly data: MvpPublicSessionView }
  | { readonly ok: false; readonly actionName: "actionMvpGetSession"; readonly error: string }
> {
  return wrap("actionMvpGetSession", () => getMvpPublicSessionView()) as never;
}

export async function actionMvpEnableAutonomous(payload?: {
  readonly forceDisableFirst?: boolean;
  /** Session budget in USDC atomic units (6 decimals). Default 1000 (0.001 USDC). */
  readonly budgetAtomic?: string;
  /** Bound owner wallet (display / audit). Never a private key. */
  readonly ownerWalletAddress?: string;
  /**
   * Live browser-funding session. Requires AGENTHIRE_MVP_REAL_SESSION_OPS=YES.
   * Default false → offline/simulated session.
   */
  readonly liveMode?: boolean;
  /**
   * Activation window in minutes (15|30|45|60). Applied at activate.
   * Rejected when unsupported or over 60.
   */
  readonly durationMinutes?: number;
  /** eip155:8453 stores a Base Mainnet Agent402 session. Default is Base Sepolia. */
  readonly network?: "eip155:8453" | "eip155:84532";
}): Promise<
  | { readonly ok: true; readonly actionName: "actionMvpEnableAutonomous"; readonly data: MvpPublicSessionView }
  | { readonly ok: false; readonly actionName: "actionMvpEnableAutonomous"; readonly error: string }
> {
  const owner =
    payload?.ownerWalletAddress &&
    /^0x[a-fA-F0-9]{40}$/.test(payload.ownerWalletAddress)
      ? (payload.ownerWalletAddress as `0x${string}`)
      : null;
  const budgetAtomic =
    payload?.budgetAtomic != null && payload.budgetAtomic !== ""
      ? BigInt(payload.budgetAtomic)
      : undefined;
  let activationTtlSec: number | undefined;
  if (payload?.durationMinutes != null) {
    const parsed = parseDurationMinutes(payload.durationMinutes);
    if (!parsed.ok) {
      return {
        ok: false,
        actionName: "actionMvpEnableAutonomous",
        error: parsed.reason,
      };
    }
    activationTtlSec = parsed.seconds;
  }
  const res = wrap("actionMvpEnableAutonomous", () =>
    payload?.liveMode === true
      ? enableMvpLiveAutonomousSession({
          forceDisableFirst: payload?.forceDisableFirst === true,
          budgetAtomic,
          activationTtlSec,
          ownerWalletAddress: owner,
          network: payload?.network,
        })
      : enableMvpOfflineAutonomousSession({
          forceDisableFirst: payload?.forceDisableFirst === true,
          budgetAtomic,
          activationTtlSec,
          ownerWalletAddress: owner,
        }),
  );
  if (res.ok) {
    writeSpendingPreferences({ authorizationMode: "eip3009Session" });
  }
  return res as never;
}

export async function actionMvpMockFund(payload?: {
  readonly chainId?: number;
  /** Exact funding amount in atomic USDC; must match session budget when set. */
  readonly amountAtomic?: string;
}): Promise<
  | { readonly ok: true; readonly actionName: "actionMvpMockFund"; readonly data: MvpPublicSessionView }
  | { readonly ok: false; readonly actionName: "actionMvpMockFund"; readonly error: string }
> {
  return wrap("actionMvpMockFund", () =>
    mockFundMvpOfflineSession({
      expectedChainId: payload?.chainId,
      amountAtomic:
        payload?.amountAtomic != null && payload.amountAtomic !== ""
          ? BigInt(payload.amountAtomic)
          : undefined,
    }),
  ) as never;
}

export async function actionMvpConfirmOnChainFunding(payload: {
  readonly txHash: string;
  readonly expectedSessionAddress: string;
  /**
   * Optional observed balance (atomic) from a trusted offline test harness.
   * Production/UI should omit this and let the server read Base Sepolia.
   * Browser e2e may pass a value only when simulating confirmation without RPC.
   */
  readonly balanceAtomic?: string;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionMvpConfirmOnChainFunding";
      readonly data: MvpPublicSessionView;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionMvpConfirmOnChainFunding";
      readonly error: string;
    }
> {
  if (
    !payload.expectedSessionAddress ||
    !/^0x[a-fA-F0-9]{40}$/.test(payload.expectedSessionAddress)
  ) {
    return {
      ok: false,
      actionName: "actionMvpConfirmOnChainFunding",
      error: "invalid_session_address",
    };
  }
  return wrapAsync("actionMvpConfirmOnChainFunding", () =>
    confirmMvpOnChainFunding({
      txHash: payload.txHash,
      expectedSessionAddress: payload.expectedSessionAddress as `0x${string}`,
      balanceAtomic:
        payload.balanceAtomic != null && payload.balanceAtomic !== ""
          ? BigInt(payload.balanceAtomic)
          : undefined,
    }),
  ) as never;
}

export async function actionMvpActivate(): Promise<
  | { readonly ok: true; readonly actionName: "actionMvpActivate"; readonly data: MvpPublicSessionView }
  | { readonly ok: false; readonly actionName: "actionMvpActivate"; readonly error: string }
> {
  return wrap("actionMvpActivate", () => activateMvpOfflineSession()) as never;
}

export async function actionMvpDisable(payload?: {
  readonly reason?: string;
}): Promise<
  | { readonly ok: true; readonly actionName: "actionMvpDisable"; readonly data: MvpPublicSessionView }
  | { readonly ok: false; readonly actionName: "actionMvpDisable"; readonly error: string }
> {
  return wrap("actionMvpDisable", () =>
    disableMvpOfflineSession({ reason: payload?.reason }),
  ) as never;
}

export async function actionMvpOfflineHire(payload?: {
  readonly hireId?: string;
  /** Service quote charge in atomic USDC (activity + fixture amount). */
  readonly chargeAmountAtomic?: string;
  readonly simulateFailure?: "insufficient" | "expired" | "uncertain" | "payment_fail";
}): Promise<
  | { readonly ok: true; readonly actionName: "actionMvpOfflineHire"; readonly data: MvpOfflineHireResult }
  | { readonly ok: false; readonly actionName: "actionMvpOfflineHire"; readonly error: string }
> {
  return wrapAsync("actionMvpOfflineHire", () =>
    runMvpOfflineFixtureHire({
      hireId: payload?.hireId,
      chargeAmountAtomic:
        payload?.chargeAmountAtomic != null && payload.chargeAmountAtomic !== ""
          ? BigInt(payload.chargeAmountAtomic)
          : undefined,
      simulateFailure: payload?.simulateFailure,
    }),
  ) as never;
}

/**
 * Live-session autonomous hire. Paid public x402 remains blocked until
 * AGENTHIRE_MVP_PAID_X402=YES (separate PO GO). Never signs/spends without that.
 */
export async function actionMvpLiveHire(payload?: {
  readonly hireId?: string;
  readonly chargeAmountAtomic?: string;
  readonly serviceEndpoint?: string;
  readonly methodLabel?: string;
  /** Agent402 hire JSON `{ data, schema }`. Quoted before any signature. */
  readonly requestBody?: { readonly data?: unknown; readonly schema?: unknown };
}): Promise<
  | { readonly ok: true; readonly actionName: "actionMvpLiveHire"; readonly data: MvpLiveHireResult }
  | { readonly ok: false; readonly actionName: "actionMvpLiveHire"; readonly error: string }
> {
  return wrapAsync("actionMvpLiveHire", () =>
    runMvpLiveAutonomousHire({
      hireId: payload?.hireId,
      chargeAmountAtomic:
        payload?.chargeAmountAtomic != null && payload.chargeAmountAtomic !== ""
          ? BigInt(payload.chargeAmountAtomic)
          : undefined,
      serviceEndpoint: payload?.serviceEndpoint,
      methodLabel: payload?.methodLabel,
      requestBody: payload?.requestBody,
    }),
  ) as never;
}

/** Fresh unpaid quote review for Hire payment panel (no signing). */
export async function actionMvpPrepareLiveHireQuote(payload?: {
  readonly serviceEndpoint?: string;
  readonly methodLabel?: string;
  /** When true, return expected pin without network (offline readiness). */
  readonly offlinePinOnly?: boolean;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionMvpPrepareLiveHireQuote";
      readonly data: ReturnType<typeof expectedLiveHireQuotePin> | Awaited<
        ReturnType<typeof fetchFreshLiveHireQuote>
      >;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionMvpPrepareLiveHireQuote";
      readonly error: string;
    }
> {
  return wrapAsync("actionMvpPrepareLiveHireQuote", async () => {
    if (payload?.offlinePinOnly === true || process.env.AGENTHIRE_MVP_PAID_X402 !== "YES") {
      return expectedLiveHireQuotePin();
    }
    return fetchFreshLiveHireQuote({
      endpoint: payload?.serviceEndpoint,
      method: payload?.methodLabel,
    });
  }) as never;
}

/** Explicit human re-arm for a live funded session that still has its key. */
export async function actionMvpRearmLiveSession(payload?: {
  readonly balanceAtomic?: string;
}): Promise<
  | {
      readonly ok: true;
      readonly actionName: "actionMvpRearmLiveSession";
      readonly data: Awaited<ReturnType<typeof rearmMvpLiveFundedSession>>;
    }
  | {
      readonly ok: false;
      readonly actionName: "actionMvpRearmLiveSession";
      readonly error: string;
    }
> {
  return wrapAsync("actionMvpRearmLiveSession", () =>
    rearmMvpLiveFundedSession({
      balanceAtomic:
        payload?.balanceAtomic != null && payload.balanceAtomic !== ""
          ? BigInt(payload.balanceAtomic)
          : undefined,
    }),
  ) as never;
}
