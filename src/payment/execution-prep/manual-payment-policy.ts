/**
 * D14.1-B/C — Reusable product manual payment operational policy.
 *
 * Replaces experiment-specific one-shot permissions for the ordinary
 * self-service hire path. Policy alone ≠ wallet spend.
 *
 * Modes:
 * - off (default): live gate closed; Authorize unavailable; unpaid quotes OK
 * - isolated-test: Authorize UI available for controlled-double orchestration
 *   (no live Mainnet payment; no real acceptance) — MUST NEVER hit real payments
 * - acceptance: reaches real transport ONLY when durable activation is active
 *   (unique policy id + bound PO payer + ≤30min expiry). Env alone is NOT enough.
 * - self-service: ordinary product path for PO/user acceptance. Authorize UI +
 *   live Mainnet payment when AGENTHIRE_MVP_PAID_X402=YES. Dynamic connected
 *   wallet is the payer — no static bound-payer activation window. Category C
 *   security (signature, quote, ceilings, one attempt per hire) remains.
 *
 * FAIL_CLOSED · OPTION_B_INACTIVE · NO_AUTO_RENEW
 */

import { getAddress } from "viem";
import {
  JSON_VALIDATION_ENDPOINT_URL,
  JSON_VALIDATION_PROVIDER_KEY,
} from "../../adapters/agent402-json-validation.ts";
import { APPROVED_USDC_BY_NETWORK } from "../../x402/challenge-types.ts";
import { AGENT402_PAY_TO } from "../autonomous/mvp-session-pins.ts";
import {
  acceptanceAllowsLiveNetworkPayment,
  readAcceptanceActivation,
  type AcceptanceActivationRecord,
} from "./acceptance-activation.ts";

export const MANUAL_PAYMENT_POLICY_VERSION =
  "d141c-manual-payment-policy@1" as const;

export type ManualPaymentPolicyMode =
  | "off"
  | "isolated-test"
  | "acceptance"
  | "self-service";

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
  /**
   * Live Mainnet paid HTTP — true only when mode=acceptance AND durable
   * activation is active. Always false for isolated-test and off.
   */
  readonly liveNetworkPaymentEnabled: boolean;
  readonly optionBActive: false;
  /** True only when durable D14.1-C acceptance activation is active. */
  readonly realAcceptanceActivated: boolean;
  /** Authorize button may be offered (isolated-test or activated acceptance). */
  readonly authorizeUiAvailable: boolean;
  readonly constraints: ManualPaymentOperationalConstraints;
  readonly note: string;
  readonly policyAloneIsNotWalletSpend: true;
  /** Present when acceptance mode requested (activated or not). */
  readonly acceptanceActivation: AcceptanceActivationRecord | null;
};

export type D141cAcceptancePolicyProposal = {
  readonly status:
    | "PROPOSED"
    | "NOT_AUTHORIZED"
    | "NOT_EXECUTED"
    | "AUTHORIZED"
    | "ACTIVATED"
    | "EXECUTED"
    | "CLOSED";
  readonly label: "D14.1-C live product acceptance";
  readonly activated: boolean;
  readonly authorized: boolean;
  readonly executed: boolean;
  readonly constraints: ManualPaymentOperationalConstraints;
  readonly hiresPlanned: 2;
  readonly perHireUsdc: "0.001";
  readonly aggregateUsdc: "0.002";
  readonly maxAttempts: 2;
  readonly note: string;
  readonly policyId: string | null;
  readonly boundPayer: `0x${string}` | null;
  readonly expiresAtIso: string | null;
};

const AGENT402_RECIPIENT = AGENT402_PAY_TO;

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
    return "acceptance";
  }
  if (
    v === "self-service" ||
    v === "self_service" ||
    v === "product" ||
    v === "po-self-service"
  ) {
    return "self-service";
  }
  return "off";
}

function paidX402CapabilityEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.AGENTHIRE_MVP_PAID_X402?.trim() === "YES";
}

/** Bounded aggregate for self-service PO acceptance (not unlimited). */
function selfServiceConstraints(): ManualPaymentOperationalConstraints {
  return baseConstraints({
    aggregateBudgetAtomic: "20000",
    aggregateBudgetHuman: "0.020 USDC",
    maxPaidAttemptsTotal: 20,
  });
}

/**
 * Resolve operational policy from environment + durable acceptance activation.
 * Default: off. Isolated-test never enables live network payment.
 * Env "acceptance" without active durable record → effective closed (mode
 * reported as acceptance requested but flags false).
 */
export function resolveManualPaymentPolicy(
  env: NodeJS.ProcessEnv = process.env,
  options?: { readonly evidenceDir?: string; readonly nowMs?: number },
): ManualPaymentPolicy {
  const requested = readMode(env.AGENTHIRE_MANUAL_PAYMENT_POLICY);
  const constraints = baseConstraints();
  const activation = readAcceptanceActivation(
    options?.evidenceDir,
    options?.nowMs,
  );
  const acceptanceLive =
    requested === "acceptance" &&
    acceptanceAllowsLiveNetworkPayment(options?.evidenceDir, options?.nowMs);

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
        "Isolated-test manual payment policy: Authorize UI available for controlled-double production orchestration ONLY. Live Mainnet payment remains OFF. Real acceptance NOT activated. Isolated-test must never pay externally.",
      policyAloneIsNotWalletSpend: true,
      acceptanceActivation: null,
    };
  }

  if (requested === "self-service") {
    const paidOk = paidX402CapabilityEnabled(env);
    const ssConstraints = selfServiceConstraints();
    if (!paidOk) {
      return {
        version: MANUAL_PAYMENT_POLICY_VERSION,
        mode: "self-service",
        executionEnabled: false,
        liveNetworkPaymentEnabled: false,
        optionBActive: false,
        realAcceptanceActivated: false,
        authorizeUiAvailable: false,
        constraints: ssConstraints,
        note:
          "Self-service mode requested but AGENTHIRE_MVP_PAID_X402 is not YES — fail closed (Authorize unavailable; unpaid quotes may still load).",
        policyAloneIsNotWalletSpend: true,
        acceptanceActivation: null,
      };
    }
    return {
      version: MANUAL_PAYMENT_POLICY_VERSION,
      mode: "self-service",
      executionEnabled: true,
      liveNetworkPaymentEnabled: true,
      optionBActive: false,
      realAcceptanceActivated: false,
      authorizeUiAvailable: true,
      constraints: ssConstraints,
      note:
        "Self-service product mode ACTIVE: dynamic connected wallet is the payer; no static bound-payer window. Live payment requires user wallet signature + AGENTHIRE_MVP_PAID_X402=YES. Per-hire max 0.001 USDC / 1 attempt; aggregate ceiling 0.020 USDC / 20 attempts for this local runtime.",
      policyAloneIsNotWalletSpend: true,
      acceptanceActivation: null,
    };
  }

  if (requested === "acceptance") {
    if (acceptanceLive) {
      return {
        version: MANUAL_PAYMENT_POLICY_VERSION,
        mode: "acceptance",
        executionEnabled: true,
        liveNetworkPaymentEnabled: true,
        optionBActive: false,
        realAcceptanceActivated: true,
        authorizeUiAvailable: true,
        constraints,
        note: `Acceptance ACTIVE policyId=${activation.policyId}; boundPayer=${activation.boundPayer}; expiresAt=${activation.expiresAtIso}. Real transport authorized under ceilings. Isolated-test path remains separate and non-live.`,
        policyAloneIsNotWalletSpend: true,
        acceptanceActivation: activation,
      };
    }
    // Env requests acceptance but durable activation missing/expired → closed.
    return {
      version: MANUAL_PAYMENT_POLICY_VERSION,
      mode: "acceptance",
      executionEnabled: false,
      liveNetworkPaymentEnabled: false,
      optionBActive: false,
      realAcceptanceActivated: false,
      authorizeUiAvailable: false,
      constraints,
      note:
        "AGENTHIRE_MANUAL_PAYMENT_POLICY=acceptance requested but durable activation is NOT active — fail closed (no live payment, Authorize unavailable). Activate only after preflight GO.",
      policyAloneIsNotWalletSpend: true,
      acceptanceActivation: activation.status === "inactive" ? null : activation,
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
    acceptanceActivation: null,
  };
}

/**
 * D14.1-C acceptance policy proposal / status mirror.
 */
export function createD141cAcceptancePolicyProposal(options?: {
  readonly evidenceDir?: string;
  readonly nowMs?: number;
}): D141cAcceptancePolicyProposal {
  const activation = readAcceptanceActivation(
    options?.evidenceDir,
    options?.nowMs,
  );
  const constraints = baseConstraints({
    aggregateBudgetAtomic: "2000",
    aggregateBudgetHuman: "0.002 USDC",
    maxPaidAttemptsTotal: 2,
  });

  if (activation.status === "active") {
    return {
      status: "ACTIVATED",
      label: "D14.1-C live product acceptance",
      activated: true,
      authorized: true,
      executed: false,
      constraints,
      hiresPlanned: 2,
      perHireUsdc: "0.001",
      aggregateUsdc: "0.002",
      maxAttempts: 2,
      note: `ACTIVATED policyId=${activation.policyId}; expires ${activation.expiresAtIso}`,
      policyId: activation.policyId,
      boundPayer: activation.boundPayer,
      expiresAtIso: activation.expiresAtIso,
    };
  }
  if (activation.status === "closed") {
    return {
      status: "CLOSED",
      label: "D14.1-C live product acceptance",
      activated: false,
      authorized: true,
      executed: true,
      constraints,
      hiresPlanned: 2,
      perHireUsdc: "0.001",
      aggregateUsdc: "0.002",
      maxAttempts: 2,
      note: `CLOSED — ${activation.closeReason ?? "closed"}`,
      policyId: activation.policyId === "inactive" ? null : activation.policyId,
      boundPayer:
        activation.boundPayer ===
        "0x0000000000000000000000000000000000000000"
          ? null
          : activation.boundPayer,
      expiresAtIso: activation.expiresAtIso,
    };
  }

  return {
    status: "PROPOSED",
    label: "D14.1-C live product acceptance",
    activated: false,
    authorized: false,
    executed: false,
    constraints,
    hiresPlanned: 2,
    perHireUsdc: "0.001",
    aggregateUsdc: "0.002",
    maxAttempts: 2,
    note:
      "PROPOSED / NOT AUTHORIZED / NOT EXECUTED — activate only after preflight GO + PO authorization. Env alone is insufficient.",
    policyId: null,
    boundPayer: null,
    expiresAtIso: null,
  };
}

export function policyAllowsAuthorizeUi(policy: ManualPaymentPolicy): boolean {
  return policy.authorizeUiAvailable === true && policy.executionEnabled === true;
}

export function policyAllowsLiveNetworkPayment(
  policy: ManualPaymentPolicy,
): boolean {
  if (policy.optionBActive !== false) return false;
  if (
    policy.mode === "acceptance" &&
    policy.liveNetworkPaymentEnabled === true &&
    policy.realAcceptanceActivated === true
  ) {
    return true;
  }
  if (
    policy.mode === "self-service" &&
    policy.liveNetworkPaymentEnabled === true &&
    policy.executionEnabled === true
  ) {
    return true;
  }
  return false;
}

/** Isolated-test / off must never claim live payment. */
export function assertIsolatedTestNeverPaysLive(
  policy: ManualPaymentPolicy,
): void {
  if (policy.mode === "isolated-test" && policy.liveNetworkPaymentEnabled) {
    throw new Error(
      "INVARIANT: isolated-test must never enable live network payment",
    );
  }
  if (policy.mode === "isolated-test" && policy.realAcceptanceActivated) {
    throw new Error(
      "INVARIANT: isolated-test must never activate real acceptance",
    );
  }
}

/**
 * Assert policy does not currently authorize live acceptance spend.
 * Used by controlled-double paths that must stay non-live.
 */
export function assertPolicyDoesNotActivateAcceptance(
  policy: ManualPaymentPolicy,
): void {
  assertIsolatedTestNeverPaysLive(policy);
  if (policy.realAcceptanceActivated !== false) {
    throw new Error(
      "controlled / offline path forbids activated real acceptance (use live orchestration)",
    );
  }
  if (policy.liveNetworkPaymentEnabled !== false) {
    throw new Error(
      "controlled / offline path forbids live network payment (use live orchestration)",
    );
  }
  if (policy.optionBActive !== false) {
    throw new Error("Option B must remain inactive");
  }
}

/** Assert acceptance is properly armed for live transport. */
export function assertAcceptanceArmedForLive(policy: ManualPaymentPolicy): void {
  assertIsolatedTestNeverPaysLive(policy);
  if (policy.mode !== "acceptance") {
    throw new Error("live path requires mode=acceptance");
  }
  if (!policy.realAcceptanceActivated || !policy.liveNetworkPaymentEnabled) {
    throw new Error("live path requires activated acceptance with live payment");
  }
  if (policy.optionBActive !== false) {
    throw new Error("Option B must remain inactive");
  }
  if (!policy.acceptanceActivation || policy.acceptanceActivation.autoRenew !== false) {
    throw new Error("acceptance activation missing or autoRenew forbidden");
  }
}

/**
 * Assert live manual path is armed via either engineering acceptance window
 * OR ordinary self-service product mode (dynamic payer; no bound window).
 */
export function assertLiveManualPaymentArmed(policy: ManualPaymentPolicy): void {
  assertIsolatedTestNeverPaysLive(policy);
  if (policy.mode === "self-service") {
    if (!policy.executionEnabled || !policy.liveNetworkPaymentEnabled) {
      throw new Error(
        "self-service live path requires AGENTHIRE_MVP_PAID_X402=YES and executionEnabled",
      );
    }
    if (policy.optionBActive !== false) {
      throw new Error("Option B must remain inactive");
    }
    if (policy.realAcceptanceActivated !== false) {
      throw new Error(
        "self-service must not use engineering acceptance activation records",
      );
    }
    return;
  }
  assertAcceptanceArmedForLive(policy);
}

export function isSelfServiceProductMode(policy: ManualPaymentPolicy): boolean {
  return policy.mode === "self-service";
}
