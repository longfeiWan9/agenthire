/**
 * Completed-card facts for a direct-hire autonomous result.
 * Display only. Does not hire, sign, or pay.
 */

import {
  buildHireCompletionSummary,
  readJsonValidationOutcome,
  type HireCompletionSummary,
} from "./successive-hire-lifecycle.ts";

export type DirectHireAutonomousCompletion = {
  readonly summary: HireCompletionSummary;
  readonly banner: string;
};

export function buildDirectHireAutonomousCompletion(input: {
  readonly ok: boolean;
  readonly serviceResult: unknown;
  readonly explorerUrl: string | null;
  readonly verifiedOnChain: boolean | null;
  readonly txHash: string | null;
  readonly agent: string;
  readonly service: string;
  readonly feeLabel: string | null;
  readonly networkLabel: string;
}): DirectHireAutonomousCompletion | null {
  const outcome = readJsonValidationOutcome(input.serviceResult);
  const settlementVerified =
    input.ok === true &&
    input.verifiedOnChain === true &&
    typeof input.txHash === "string" &&
    input.txHash.length > 0;
  const summary = buildHireCompletionSummary({
    flags: {
      offlineOk: false,
      agent402: {
        ok: input.ok,
        settlementVerified,
        serviceOk: input.ok,
        explorerUrl: input.explorerUrl,
        settlementClass: settlementVerified ? "verified" : "not_evaluated",
        validationValid: outcome?.valid ?? null,
        validationErrors: outcome?.errors ?? null,
      },
    },
    agent: input.agent,
    service: input.service,
    feeLabel: input.feeLabel,
    networkLabel: input.networkLabel,
  });
  if (!summary) return null;
  const banner = settlementVerified
    ? input.networkLabel === "Base Mainnet"
      ? "Hire completed — live Mainnet payment and settlement verified."
      : "Hire completed — service result and settlement verified."
    : input.ok
      ? "Service completed — settlement verification unavailable or pending reconciliation."
      : summary.title;
  return { summary, banner };
}

/** Isolated screenshot fixture. Not used by the live hire path. */
export function previewAutonomousMainnetCompletion(): DirectHireAutonomousCompletion {
  const built = buildDirectHireAutonomousCompletion({
    ok: true,
    serviceResult: { valid: true, errors: [] },
    txHash:
      "0xe78313a20e9c589daf856eef3e75b97f21975fb6f7d81dc4019092cf822396d5",
    explorerUrl:
      "https://basescan.org/tx/0xe78313a20e9c589daf856eef3e75b97f21975fb6f7d81dc4019092cf822396d5",
    verifiedOnChain: true,
    agent: "Agent402 #94639",
    service: "JSON validation",
    feeLabel: "0.001 USDC",
    networkLabel: "Base Mainnet",
  });
  if (!built) {
    throw new Error("autonomous mainnet completion preview unavailable");
  }
  return built;
}
