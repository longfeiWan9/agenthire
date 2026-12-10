"use server";

/**
 * Day-1 MVP server actions for UI-native EIP-3009 session.
 * Responses are scanned for key-like material before return.
 */

import {
  disableMvpOfflineSession,
  enableMvpOfflineAutonomousSession,
  getMvpPublicSessionView,
  mockFundMvpOfflineSession,
  activateMvpOfflineSession,
  runMvpOfflineFixtureHire,
  type MvpPublicSessionView,
  type MvpOfflineHireResult,
} from "../payment/autonomous/eip3009-mvp-offline-session.ts";
import { writeSpendingPreferences } from "../payment/autonomous/spending-policy-store.ts";

function scanSecrets(payload: unknown): void {
  const text = JSON.stringify(payload);
  if (
    /"privateKey"|-----BEGIN|AGENTHIRE_SESSION_KEY|serviceToken/.test(text)
  ) {
    throw new Error("REFUSING_SECRET_LEAK_IN_SERVER_ACTION_RESPONSE");
  }
  const re = /"([^"]+)"\s*:\s*"(0x[a-fA-F0-9]{64})"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) != null) {
    const key = m[1]!.toLowerCase();
    if (
      key.includes("tx") ||
      key.includes("hash") ||
      key.includes("receipt") ||
      key === "nonce"
    ) {
      continue;
    }
    throw new Error(`REFUSING_SECRET_LEAK_FIELD:${m[1]}`);
  }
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
}): Promise<
  | { readonly ok: true; readonly actionName: "actionMvpEnableAutonomous"; readonly data: MvpPublicSessionView }
  | { readonly ok: false; readonly actionName: "actionMvpEnableAutonomous"; readonly error: string }
> {
  const res = wrap("actionMvpEnableAutonomous", () =>
    enableMvpOfflineAutonomousSession({
      forceDisableFirst: payload?.forceDisableFirst === true,
      budgetAtomic:
        payload?.budgetAtomic != null && payload.budgetAtomic !== ""
          ? BigInt(payload.budgetAtomic)
          : undefined,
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
  readonly simulateFailure?: "insufficient" | "expired" | "uncertain" | "payment_fail";
}): Promise<
  | { readonly ok: true; readonly actionName: "actionMvpOfflineHire"; readonly data: MvpOfflineHireResult }
  | { readonly ok: false; readonly actionName: "actionMvpOfflineHire"; readonly error: string }
> {
  return wrapAsync("actionMvpOfflineHire", () =>
    runMvpOfflineFixtureHire({
      hireId: payload?.hireId,
      simulateFailure: payload?.simulateFailure,
    }),
  ) as never;
}
