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
  /** Used when the body has no JSON-validation boolean, such as a block number. */
  readonly serviceResultLabel?: string | null;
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
    flags: outcome
      ? {
          offlineOk: false,
          agent402: {
            ok: input.ok,
            settlementVerified,
            serviceOk: input.ok,
            explorerUrl: input.explorerUrl,
            settlementClass: settlementVerified ? "verified" : "not_evaluated",
            validationValid: outcome.valid,
            validationErrors: outcome.errors,
          },
        }
      : {
          offlineOk: false,
          liveUi: {
            ok: input.ok,
            settlementVerified,
            explorerUrl: input.explorerUrl,
          },
        },
    agent: input.agent,
    service: input.service,
    feeLabel: input.feeLabel,
    networkLabel: input.networkLabel,
  });
  if (!summary) return null;
  const labeled =
    outcome == null && input.serviceResultLabel
      ? { ...summary, serviceLabel: input.serviceResultLabel }
      : summary;
  const banner = settlementVerified
    ? input.networkLabel === "Base Mainnet"
      ? "Hire completed — live Mainnet payment and settlement verified."
      : "Hire completed — service result and settlement verified."
    : input.ok
      ? "Service completed — settlement verification unavailable or pending reconciliation."
      : labeled.title;
  return { summary: labeled, banner };
}

const SEPOLIA_BLOCK_RESULT = "Latest Base Sepolia block is 71164416.";
const SEPOLIA_TX =
  "0xb97b2020c21e8c21e5c29177f4b7eed3c635421bc81fb0a60bf0ff19a5d3dd64";

/** Isolated screenshot fixture. Not used by the live hire path. */
export function previewAutonomousSepoliaCompletion(): DirectHireAutonomousCompletion {
  const built = buildDirectHireAutonomousCompletion({
    ok: true,
    serviceResult: null,
    serviceResultLabel: SEPOLIA_BLOCK_RESULT,
    txHash: SEPOLIA_TX,
    explorerUrl: `https://sepolia.basescan.org/tx/${SEPOLIA_TX}`,
    verifiedOnChain: true,
    agent: "QuickNode",
    service: "QuickNode — Get latest block number",
    feeLabel: "0.001 USDC",
    networkLabel: "Base Sepolia",
  });
  if (!built) {
    throw new Error("autonomous sepolia completion preview unavailable");
  }
  return built;
}

export type AutonomousHirePreview = {
  readonly completion: DirectHireAutonomousCompletion;
  readonly userMessage: string;
  readonly assistantMessage: string;
  readonly paymentMode: "manual" | "autonomous";
};

/** Static assistant transcript for an isolated completed-hire screenshot. */
export function previewAutonomousHireConversation(
  network: "mainnet" | "sepolia",
  paymentMode: "manual" | "autonomous" = "autonomous",
): AutonomousHirePreview {
  const completion =
    network === "mainnet"
      ? previewAutonomousMainnetCompletion()
      : previewAutonomousSepoliaCompletion();
  const userMessage =
    network === "mainnet"
      ? 'Validate this JSON: { "hello": "world" }'
      : "What is the latest block on Base Sepolia?";
  const assistantMessage = [
    "Payment settled and the service returned a result.",
    "The completed card has the service result and the settlement link.",
    `Paid 0.001 USDC on ${completion.summary.networkLabel}.`,
    "Your session allowance was used — check Payment Policies for the remaining balance.",
  ].join("\n");
  return { completion, userMessage, assistantMessage, paymentMode };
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
