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

export const UNPAID_QUOTE_POLICY_VERSION = "d141-unpaid-quote-policy@1" as const;

export type UnpaidQuoteAcquisitionMode = "enabled" | "disabled";

export type UnpaidQuotePolicy = {
  readonly version: typeof UNPAID_QUOTE_POLICY_VERSION;
  /** When disabled: no external/fixture quote request; UI must state clearly. */
  readonly acquisitionEnabled: boolean;
  /**
   * Network unpaid HTTP (402 challenge). Default false — D14.1 offline
   * validation uses controlled fixtures only. Enabling this does NOT open
   * paid execution.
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
 * Resolve unpaid quote policy from environment.
 * Defaults: acquisition enabled (fixture/simulated), network unpaid OFF.
 * Never opens paid execution.
 */
export function resolveUnpaidQuotePolicy(env: NodeJS.ProcessEnv = process.env): UnpaidQuotePolicy {
  const mode = readMode(env.AGENTHIRE_UNPAID_QUOTE_ACQUISITION);
  const allowNetwork = readNetworkFlag(env.AGENTHIRE_UNPAID_QUOTE_NETWORK);
  const acquisitionEnabled = mode === "enabled";
  return {
    version: UNPAID_QUOTE_POLICY_VERSION,
    acquisitionEnabled,
    allowNetworkUnpaidRequest: acquisitionEnabled && allowNetwork,
    paidExecutionGateOpen: false,
    optionBActive: false,
    consumesPaidExecutionUnsignedSlot: false,
    note: acquisitionEnabled
      ? allowNetwork
        ? "Unpaid quote acquisition enabled (network allowed). Paid execution gate stays closed."
        : "Unpaid quote acquisition enabled (fixture/simulated only). Paid execution gate stays closed."
      : "Unpaid quote acquisition intentionally disabled. No quote request will be issued.",
  };
}

export function unpaidQuotePolicyBlocksRequest(policy: UnpaidQuotePolicy): boolean {
  return !policy.acquisitionEnabled;
}
