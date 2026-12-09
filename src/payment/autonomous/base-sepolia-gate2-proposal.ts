/**
 * D15.3-D4A — Base Sepolia GATE 2B authorization scope proposal.
 * Labeled NOT AUTHORIZED. Gate 2A (this assignment) is offline hardening only.
 */

export const BASE_SEPOLIA_GATE2_PROPOSAL_VERSION =
  "d153d4a-base-sepolia-gate2-proposal@1" as const;

export type Gate2Proposal = {
  readonly version: typeof BASE_SEPOLIA_GATE2_PROPOSAL_VERSION;
  readonly authorized: false;
  readonly label: "NOT AUTHORIZED";
  readonly gate: "2B";
  readonly title: "Owner authorization of Hybrid-bound ERC-7710 parent permission";
  readonly chainId: 84532;
  readonly prerequisiteGate2A: {
    readonly completedOffline: true;
    readonly includes: readonly string[];
  };
  readonly proposedScope: {
    readonly signatures: {
      readonly ethSignTypedDataV4Count: number;
      readonly signer: "owner-eoa";
      readonly delegator: "hybrid-sa";
      readonly method: "eth_signTypedData_v4";
    };
    readonly publicTxs: number;
    readonly userOps: number;
    readonly usdcFunding: string;
    readonly ethForGas: string;
    readonly x402Payments: number;
    readonly eip7702: false;
  };
  readonly excludes: readonly string[];
  readonly stopConditions: readonly string[];
  readonly note: string;
};

/**
 * Proposed Gate 2B scope — NOT AUTHORIZED. Do not execute.
 */
export function buildBaseSepoliaGate2Proposal(): Gate2Proposal {
  return {
    version: BASE_SEPOLIA_GATE2_PROPOSAL_VERSION,
    authorized: false,
    label: "NOT AUTHORIZED",
    gate: "2B",
    title:
      "Owner authorization of Hybrid-bound ERC-7710 parent permission",
    chainId: 84532,
    prerequisiteGate2A: {
      completedOffline: true,
      includes: [
        "Fail-closed permission preview (SDK-encoded)",
        "Authorization envelope guards",
        "Owner EOA vs Hybrid delegator separation",
        "Anti-7702 / anti-method-substitution checks",
        "Offline signing-path feasibility (no real signature)",
        "Read-only Base Sepolia rechecks",
        "Offline regression tests",
        "UX review states Offline / Prepared unsigned / Signed / Active",
      ],
    },
    proposedScope: {
      signatures: {
        ethSignTypedDataV4Count: 1,
        signer: "owner-eoa",
        delegator: "hybrid-sa",
        method: "eth_signTypedData_v4",
      },
      publicTxs: 0,
      userOps: 0,
      usdcFunding: "0 (still Gate 3+)",
      ethForGas: "0 for create-sign; revoke later needs separate gas auth",
      x402Payments: 0,
      eip7702: false,
    },
    excludes: [
      "EIP-7702 code delegation",
      "eth_sendTransaction permission paths",
      "USDC funding / transfers",
      "x402 / paid OpenAI",
      "DelegationManager.redeemDelegations",
      "Gate 3–5 financial operations",
      "Any amount/expiry without explicit PO decision (fixture values must be replaced)",
    ],
    stopConditions: [
      "PO has not signed a separate Gate 2B authorization",
      "Envelope guards fail",
      "Owner code nonempty / EIP-7702 present",
      "MetaMask smart-account mode on",
      "Typed-data delegator ≠ Hybrid SA",
      "Spend amount or expiry still fixture-only",
    ],
    note: "D15.3-D4A produces a reviewable fail-closed proposal only. Success ≠ spending authority granted. Gate 2B remains NOT AUTHORIZED.",
  };
}
