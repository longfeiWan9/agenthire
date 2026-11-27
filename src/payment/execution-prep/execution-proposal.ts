/**
 * D9.2-C C5 — Draft execution proposal for Jambo Sepolia smoke.
 *
 * Always labeled DRAFT / NOT AUTHORIZED / NO SIGNING / NO PAYMENT.
 */

import {
  createInactiveJamboExperimentalPermission,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  type ScopedExperimentalPermission,
} from "./experimental-permission.ts";

export const EXECUTION_PROPOSAL_VERSION = "1.0" as const;

export type PayerDesignation =
  | { readonly status: "PAYER_DESIGNATION_PENDING"; readonly address: null }
  | { readonly status: "DESIGNATED_PUBLIC"; readonly address: `0x${string}` };

export type DraftExecutionProposal = {
  readonly version: typeof EXECUTION_PROPOSAL_VERSION;
  readonly label: "DRAFT / NOT AUTHORIZED / NO SIGNING / NO PAYMENT";
  readonly authorized: false;
  readonly signingAuthorized: false;
  readonly livePaymentAuthorized: false;
  readonly provider: {
    readonly name: "Jambo";
    readonly agentId: "368";
    readonly registryAddress: typeof JAMBO_SEPOLIA_SMOKE_SCOPE.registryAddress;
    readonly owner: "0xd66daf5aa13EBC65C658DC45A9424CEF6AE17cf2";
    readonly agentWallet: "0xd66daf5aa13EBC65C658DC45A9424CEF6AE17cf2";
    readonly payTo: typeof JAMBO_SEPOLIA_SMOKE_SCOPE.payTo;
    readonly payToRelationship: "undocumented-differs-from-owner-wallet";
    readonly method: "GET";
    readonly endpointUrl: typeof JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl;
  };
  readonly payment: {
    readonly network: "eip155:84532";
    readonly scheme: "exact";
    readonly asset: typeof JAMBO_SEPOLIA_SMOKE_SCOPE.asset;
    readonly amountAtomic: "1000";
    readonly maxAmountAtomic: "1000";
    readonly maxAttempts: 1;
    readonly eip3009: "sdk-default-absent";
  };
  readonly risks: {
    readonly facilitator: "FACILITATOR_UNVERIFIED";
    readonly recipient: "UNDOCUMENTED_PAYTO";
    readonly agentJson: "STALE_vs_onchain_368";
  };
  readonly payer: PayerDesignation;
  readonly experimentalPermission: ScopedExperimentalPermission;
  readonly prerequisites: readonly string[];
  readonly capabilityNote: "smoke-test for generic payment infra — not product capability boundary";
};

export function buildDraftJamboExecutionProposal(options?: {
  readonly payerAddress?: `0x${string}` | null;
}): DraftExecutionProposal {
  const payer: PayerDesignation =
    options?.payerAddress != null
      ? { status: "DESIGNATED_PUBLIC", address: options.payerAddress }
      : { status: "PAYER_DESIGNATION_PENDING", address: null };

  return {
    version: EXECUTION_PROPOSAL_VERSION,
    label: "DRAFT / NOT AUTHORIZED / NO SIGNING / NO PAYMENT",
    authorized: false,
    signingAuthorized: false,
    livePaymentAuthorized: false,
    provider: {
      name: "Jambo",
      agentId: "368",
      registryAddress: JAMBO_SEPOLIA_SMOKE_SCOPE.registryAddress,
      owner: "0xd66daf5aa13EBC65C658DC45A9424CEF6AE17cf2",
      agentWallet: "0xd66daf5aa13EBC65C658DC45A9424CEF6AE17cf2",
      payTo: JAMBO_SEPOLIA_SMOKE_SCOPE.payTo,
      payToRelationship: "undocumented-differs-from-owner-wallet",
      method: "GET",
      endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
    },
    payment: {
      network: "eip155:84532",
      scheme: "exact",
      asset: JAMBO_SEPOLIA_SMOKE_SCOPE.asset,
      amountAtomic: "1000",
      maxAmountAtomic: "1000",
      maxAttempts: 1,
      eip3009: "sdk-default-absent",
    },
    risks: {
      facilitator: "FACILITATOR_UNVERIFIED",
      recipient: "UNDOCUMENTED_PAYTO",
      agentJson: "STALE_vs_onchain_368",
    },
    payer,
    experimentalPermission: createInactiveJamboExperimentalPermission(),
    prerequisites: [
      "human authorization of scoped experimental permission (facilitator + recipient risks separately)",
      "designate public testnet payer address (no keys in repo)",
      "fund payer with Sepolia ETH + Sepolia USDC outside AgentHire",
      "wire guarded real signer behind fail-closed gates (not in D9.2-C)",
      "enable live paid transport for single reserved attempt only",
      "independent settlement verification after paid response",
      "validate Jambo demo JSON response",
    ],
    capabilityNote:
      "smoke-test for generic payment infra — not product capability boundary",
  };
}
