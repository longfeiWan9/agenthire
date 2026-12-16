/**
 * D14.1 — Unpaid quote acquisition policy (separate from paid execution).
 *
 * Quote acquisition must not sign, paid-POST, or consume paid-execution
 * one-shot permission. Consumed D13.5-B / D13.7-B paid auth alone must not
 * block hire prep or a permitted unpaid quote.
 *
 * Migration note:
 * - Pre-D14.1 Agent402 Mainnet path coupled unpaid 402 challenges to the
 *   experiment durable `unsignedChallenges` one-shot used for paid execution.
 * - D14.1 introduces an explicit unpaid-quote policy. Existing paid-exec
 *   gates, Option B, and durable signing/paid counters remain unchanged and
 *   do not become more permissive.
 *
 * GATE_CLOSED / OPTION_B_INACTIVE / NO_LIVE_SIGNING / NO_LIVE_PAYMENT
 */

import { acceptanceAllowsUnpaidNetwork } from "./acceptance-activation.ts";

export const UNPAID_QUOTE_POLICY_VERSION = "d141-unpaid-quote-policy@1" as const;

export type UnpaidQuoteAcquisitionMode = "enabled" | "disabled";

export type UnpaidQuotePolicy = {
  readonly version: typeof UNPAID_QUOTE_POLICY_VERSION;
  /** When disabled: no external/fixture quote request; UI must state clearly. */
  readonly acquisitionEnabled: boolean;
  /**
   * Network unpaid HTTP (402 challenge). Default false — D14.1 offline
   * validation uses controlled fixtures only. Enabling this does NOT open
   * paid execution. Under D14.1-C, network also requires active acceptance.
   */
  readonly allowNetworkUnpaidRequest: boolean;
  /** Paid execution remains independently gated (always closed here). */
  readonly paidExecutionGateOpen: false;
  readonly optionBActive: false;
  readonly consumesPaidExecutionUnsignedSlot: false;
  readonly note: string;
};

function readMode(raw: string | undefined): UnpaidQuoteAcquisitionMode {
  const v = (raw ?? "enabled").trim().toLowerCase();
  if (v === "0" || v === "false" || v === "off" || v === "disabled") {
    return "disabled";
  }
  return "enabled";
}

function readNetworkFlag(raw: string | undefined): boolean {
  const v = (raw ?? "0").trim().toLowerCase();
  return v === "1" || v === "true" || v === "on" || v === "enabled";
}

/**
 * Self-service product mode with paid x402 armed may load a fresh Base
 * Mainnet 402 challenge. The quote itself does not sign or pay. Wallet
 * confirmation, exact terms, one attempt, and the spending ceiling stay on
 * the paid path. Default and acceptance-less env flags stay closed.
 */
function selfServiceFreshMainnetQuoteAllowed(env: NodeJS.ProcessEnv): boolean {
  const mode = (env.AGENTHIRE_MANUAL_PAYMENT_POLICY ?? "").trim().toLowerCase();
  const selfService =
    mode === "self-service" ||
    mode === "self_service" ||
    mode === "product" ||
    mode === "po-self-service";
  return selfService && env.AGENTHIRE_MVP_PAID_X402?.trim() === "YES";
}

/**
 * Resolve unpaid quote policy from environment (+ optional acceptance gate).
 * Defaults: acquisition enabled (fixture/simulated), network unpaid OFF.
 * Network unpaid requires BOTH AGENTHIRE_UNPAID_QUOTE_NETWORK=1 AND
 * (when requireAcceptanceForNetwork) an active D14.1-C acceptance session.
 * Never opens paid execution by itself.
 */
export function resolveUnpaidQuotePolicy(
  env: NodeJS.ProcessEnv = process.env,
  options?: {
    readonly acceptanceUnpaidNetworkAllowed?: boolean;
    readonly requireAcceptanceForNetwork?: boolean;
    readonly evidenceDir?: string;
  },
): UnpaidQuotePolicy {
  const mode = readMode(env.AGENTHIRE_UNPAID_QUOTE_ACQUISITION);
  const envNetwork = readNetworkFlag(env.AGENTHIRE_UNPAID_QUOTE_NETWORK);
  const acquisitionEnabled = mode === "enabled";
  const requireAcceptance = options?.requireAcceptanceForNetwork !== false;
  const acceptanceOk =
    options?.acceptanceUnpaidNetworkAllowed === true ||
    (requireAcceptance &&
      acceptanceAllowsUnpaidNetwork(options?.evidenceDir));
  const acceptanceNetwork =
    acquisitionEnabled && envNetwork
      ? requireAcceptance
        ? acceptanceOk
        : true
      : false;
  const selfServiceNetwork =
    acquisitionEnabled && selfServiceFreshMainnetQuoteAllowed(env);
  const allowNetwork = acceptanceNetwork || selfServiceNetwork;
  return {
    version: UNPAID_QUOTE_POLICY_VERSION,
    acquisitionEnabled,
    allowNetworkUnpaidRequest: allowNetwork,
    paidExecutionGateOpen: false,
    optionBActive: false,
    consumesPaidExecutionUnsignedSlot: false,
    note: !acquisitionEnabled
      ? "Unpaid quote acquisition intentionally disabled. No quote request will be issued."
      : selfServiceNetwork
        ? "Fresh Base Mainnet quote enabled for self-service. The quote does not pay; the user confirms the exact terms in their wallet."
        : acceptanceNetwork
          ? "Unpaid quote acquisition enabled (network allowed under active acceptance). Payment still requires a separate user confirmation."
          : envNetwork && requireAcceptance && !acceptanceOk
            ? "Unpaid quote acquisition enabled (fixture/simulated only). Network unpaid blocked until acceptance is active."
            : "Unpaid quote acquisition enabled (fixture/simulated only). A live Mainnet quote requires self-service with paid x402 armed, or an active acceptance window.",
  };
}

export function unpaidQuotePolicyBlocksRequest(policy: UnpaidQuotePolicy): boolean {
  return !policy.acquisitionEnabled;
}
