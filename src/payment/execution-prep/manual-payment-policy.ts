/**
 * D14.1-B — Reusable product manual payment operational policy.
 *
 * Replaces experiment-specific one-shot permissions for the ordinary
 * self-service hire path. Policy alone ≠ wallet spend.
 *
 * Modes:
 * - off (default): live gate closed; Authorize unavailable; unpaid quotes OK
 * - isolated-test: Authorize UI available for controlled-double orchestration
 *   (no live Mainnet payment; no real acceptance)
 * - acceptance: prepared for D14.1-C (2 hires × 0.001 USDC, 0.002 aggregate,
 *   2 attempts) — NOT ACTIVATED in D14.1-B
 *
 * GATE_CLOSED / OPTION_B_INACTIVE / NO_LIVE_SIGNING / NO_LIVE_PAYMENT (B)
 */

import { getAddress } from "viem";
import {
  JSON_VALIDATION_ENDPOINT_URL,
  JSON_VALIDATION_PROVIDER_KEY,
} from "../../adapters/agent402-json-validation.ts";
import { APPROVED_USDC_BY_NETWORK } from "../../x402/challenge-types.ts";

export const MANUAL_PAYMENT_POLICY_VERSION =
  "d141b-manual-payment-policy@1" as const;

export type ManualPaymentPolicyMode = "off" | "isolated-test" | "acceptance";

export type ManualPaymentOperationalConstraints = {
  readonly network: "eip155:8453";
  readonly chainId: 8453;
  readonly providerKey: typeof JSON_VALIDATION_PROVIDER_KEY;
  readonly serviceId: "json-validation@1.0";
  readonly endpointUrl: typeof JSON_VALIDATION_ENDPOINT_URL;
  readonly method: "POST";
  readonly scheme: "exact";
  readonly asset: `0x${string}`;
  readonly recipient: `0x${string}`;
  readonly perHireMaxAtomic: "1000";
  readonly perHireMaxHuman: "0.001 USDC";
  readonly aggregateBudgetAtomic: string;
  readonly aggregateBudgetHuman: string;
  readonly maxPaidAttemptsTotal: number;
  readonly maxPaidAttemptsPerHire: 1;
  readonly automaticRetries: 0;
  readonly validityMs: number;
};

export type ManualPaymentPolicy = {
  readonly version: typeof MANUAL_PAYMENT_POLICY_VERSION;
  readonly mode: ManualPaymentPolicyMode;
  /** Master execution arm — false unless isolated-test or activated acceptance. */
  readonly executionEnabled: boolean;
  /** Live Mainnet paid HTTP — always false in D14.1-B (acceptance not activated). */
  readonly liveNetworkPaymentEnabled: false;
  readonly optionBActive: false;
  readonly realAcceptanceActivated: false;
  /** Authorize button may be offered (isolated-test only in B). */
  readonly authorizeUiAvailable: boolean;
  readonly constraints: ManualPaymentOperationalConstraints;
  readonly note: string;
  readonly policyAloneIsNotWalletSpend: true;
};

export type D141cAcceptancePolicyProposal = {
  readonly status: "PROPOSED" | "NOT_AUTHORIZED" | "NOT_EXECUTED";
  readonly label: "D14.1-C live product acceptance";
  readonly activated: false;
  readonly authorized: false;
  readonly executed: false;
  readonly constraints: ManualPaymentOperationalConstraints;
  readonly hiresPlanned: 2;
  readonly perHireUsdc: "0.001";
  readonly aggregateUsdc: "0.002";
  readonly maxAttempts: 2;
  readonly note: string;
};

const AGENT402_RECIPIENT =
  "0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0" as const;

const DEFAULT_VALIDITY_MS = 240_000;

function baseConstraints(overrides?: {
  readonly aggregateBudgetAtomic?: string;
  readonly aggregateBudgetHuman?: string;
  readonly maxPaidAttemptsTotal?: number;
}): ManualPaymentOperationalConstraints {
  const asset = getAddress(APPROVED_USDC_BY_NETWORK["eip155:8453"]);
  const recipient = getAddress(AGENT402_RECIPIENT);
  return {
    network: "eip155:8453",
    chainId: 8453,
    providerKey: JSON_VALIDATION_PROVIDER_KEY,
    serviceId: "json-validation@1.0",
    endpointUrl: JSON_VALIDATION_ENDPOINT_URL,
    method: "POST",
    scheme: "exact",
    asset,
    recipient,
    perHireMaxAtomic: "1000",
    perHireMaxHuman: "0.001 USDC",
    aggregateBudgetAtomic: overrides?.aggregateBudgetAtomic ?? "2000",
    aggregateBudgetHuman: overrides?.aggregateBudgetHuman ?? "0.002 USDC",
    maxPaidAttemptsTotal: overrides?.maxPaidAttemptsTotal ?? 2,
    maxPaidAttemptsPerHire: 1,
    automaticRetries: 0,
    validityMs: DEFAULT_VALIDITY_MS,
  };
}

function readMode(raw: string | undefined): ManualPaymentPolicyMode {
  const v = (raw ?? "off").trim().toLowerCase();
  if (v === "isolated-test" || v === "isolated_test" || v === "isolated") {
    return "isolated-test";
  }
  if (v === "acceptance" || v === "d141c" || v === "live-acceptance") {
    // Acceptance policy may be prepared, but D14.1-B must not activate it.
    // Resolving "acceptance" from env still yields NOT activated — falls to off
    // for execution. Callers that need the proposal use createD141c…().
    return "acceptance";
  }
  return "off";
}

/**
 * Resolve operational policy from environment.
 * Default: off. Live network payment never enabled in B.
 * Env value "acceptance" is treated as proposed-but-not-activated → effective off.
 */
export function resolveManualPaymentPolicy(
  env: NodeJS.ProcessEnv = process.env,
): ManualPaymentPolicy {
  const requested = readMode(env.AGENTHIRE_MANUAL_PAYMENT_POLICY);
  const constraints = baseConstraints();

  if (requested === "isolated-test") {
    return {
      version: MANUAL_PAYMENT_POLICY_VERSION,
      mode: "isolated-test",
      executionEnabled: true,
      liveNetworkPaymentEnabled: false,
      optionBActive: false,
      realAcceptanceActivated: false,
      authorizeUiAvailable: true,
      constraints,
      note:
        "Isolated-test manual payment policy: Authorize UI available for controlled-double production orchestration. Live Mainnet payment remains OFF. Real acceptance NOT activated.",
      policyAloneIsNotWalletSpend: true,
    };
  }

  // acceptance requested → prepared semantics but NOT activated in B
  if (requested === "acceptance") {
    return {
      version: MANUAL_PAYMENT_POLICY_VERSION,
      mode: "off",
      executionEnabled: false,
      liveNetworkPaymentEnabled: false,
      optionBActive: false,
      realAcceptanceActivated: false,
      authorizeUiAvailable: false,
      constraints,
      note:
        "AGENTHIRE_MANUAL_PAYMENT_POLICY=acceptance ignored for activation in D14.1-B — acceptance remains PROPOSED / NOT AUTHORIZED / NOT EXECUTED. Effective mode=off.",
      policyAloneIsNotWalletSpend: true,
    };
  }

  return {
    version: MANUAL_PAYMENT_POLICY_VERSION,
    mode: "off",
    executionEnabled: false,
    liveNetworkPaymentEnabled: false,
    optionBActive: false,
    realAcceptanceActivated: false,
    authorizeUiAvailable: false,
    constraints,
    note:
      "Manual payment policy OFF (default). Unpaid quotes may still load. Paid execution / Authorize unavailable. Live gate closed.",
    policyAloneIsNotWalletSpend: true,
  };
}

/**
 * D14.1-C acceptance policy proposal — prepare only.
 * Status remains PROPOSED / NOT AUTHORIZED / NOT EXECUTED.
 */
export function createD141cAcceptancePolicyProposal(): D141cAcceptancePolicyProposal {
  return {
    status: "PROPOSED",
    label: "D14.1-C live product acceptance",
    activated: false,
    authorized: false,
    executed: false,
    constraints: baseConstraints({
      aggregateBudgetAtomic: "2000",
      aggregateBudgetHuman: "0.002 USDC",
      maxPaidAttemptsTotal: 2,
    }),
    hiresPlanned: 2,
    perHireUsdc: "0.001",
    aggregateUsdc: "0.002",
    maxAttempts: 2,
    note:
      "PROPOSED / NOT AUTHORIZED / NOT EXECUTED — do not activate in D14.1-B. Requires separate technical acceptance + human authorization before D14.1-C live.",
  };
}

export function policyAllowsAuthorizeUi(policy: ManualPaymentPolicy): boolean {
  return policy.authorizeUiAvailable === true && policy.executionEnabled === true;
}

export function policyAllowsLiveNetworkPayment(
  policy: ManualPaymentPolicy,
): boolean {
  // Both flags are typed `false` in D14.1-B — keep the conjunction for
  // forward-compatible call sites when acceptance may later widen the type.
  return Boolean(
    (policy as { liveNetworkPaymentEnabled: boolean }).liveNetworkPaymentEnabled &&
      (policy as { realAcceptanceActivated: boolean }).realAcceptanceActivated,
  );
}

export function assertPolicyDoesNotActivateAcceptance(
  policy: ManualPaymentPolicy,
): void {
  if (policy.realAcceptanceActivated !== false) {
    throw new Error(
      "D14.1-B forbids activating real acceptance policy (NO_LIVE_PAYMENT)",
    );
  }
  if (policy.liveNetworkPaymentEnabled !== false) {
    throw new Error(
      "D14.1-B forbids enabling live network payment (NO_LIVE_PAYMENT)",
    );
  }
  if (policy.optionBActive !== false) {
    throw new Error("Option B must remain inactive");
  }
}
