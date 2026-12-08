/**
 * D15.3-B2 — Base Sepolia readiness package (plan only — not executed).
 * Explicitly NOT financial authorization.
 */

export type ReadinessStage =
  | "1_local_offline_completion"
  | "2_public_read_only_readiness"
  | "3_public_deployment"
  | "4_owner_signing_delegation_grant"
  | "5_real_testnet_payment"
  | "6_independent_external_seller_compatibility";

export function buildBaseSepoliaReadinessPackage(): {
  readonly mode: "PLAN_ONLY / NO_EXECUTION / NOT_FINANCIAL_AUTHORIZATION";
  readonly network: "eip155:84532";
  readonly proposedTestBudgetUsdc: string;
  readonly proposedExactTxCount: number;
  readonly requirements: Record<string, string>;
  readonly stages: readonly {
    readonly id: ReadinessStage;
    readonly status: "done" | "ready_to_plan" | "blocked" | "requires_po";
    readonly note: string;
  }[];
  readonly emergencyShutdown: readonly string[];
} {
  return {
    mode: "PLAN_ONLY / NO_EXECUTION / NOT_FINANCIAL_AUTHORIZATION",
    network: "eip155:84532",
    proposedTestBudgetUsdc: "0.01",
    proposedExactTxCount: 5,
    requirements: {
      delegationManager:
        "0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3 (MetaMask DF v1.3.0 Base Sepolia — verify bytecode before use)",
      erc20PeriodTransferEnforcer:
        "0x474e3Ae7E169e940607cC624Da8A15Eb120139aB (docs)",
      erc20TransferAmountEnforcer:
        "0xf100b0819427117EcF76Ed94B358B1A5b5C6D2Fc (docs)",
      hybridDeleGatorImpl:
        "0x48dBe696A4D990079e039489bA2053B36E8FFEC4 (docs)",
      usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      smartAccount: "Hybrid DeleGator deployed via SimpleFactory for owner EOA",
      ownerWallet: "Fresh throwaway Sepolia owner — never reuse production keys",
      sessionDelegate: "Fresh throwaway session key",
      gasPayer: "Owner EOA funded with Sepolia ETH for UserOps / handleOps path",
      facilitator:
        "Pin host whose /supported signers match chosen SDK constant set (prod vs dev)",
      sellerFixture: "Self-hosted MetaMask-docs sample or lab fixture on Sepolia",
      publicRpc: "Read+write Sepolia RPC only after Stage 3 GO",
      expiryRevocation:
        "Parent TimestampEnforcer + owner UserOp disableDelegation; revoke before leaving funds",
      settlementEvidence:
        "Explorer tx to DelegationManager.redeemDelegations + USDC Transfer logs",
    },
    stages: [
      {
        id: "1_local_offline_completion",
        status: "done",
        note: "B1 vertical slice + B2 hardening (this assignment)",
      },
      {
        id: "2_public_read_only_readiness",
        status: "ready_to_plan",
        note: "Facilitator /supported probes + address verification",
      },
      {
        id: "3_public_deployment",
        status: "requires_po",
        note: "SA deploy / fixture host — needs PO GO; not authorized here",
      },
      {
        id: "4_owner_signing_delegation_grant",
        status: "requires_po",
        note: "Real wallet signatures — needs PO GO",
      },
      {
        id: "5_real_testnet_payment",
        status: "requires_po",
        note: "Tiny USDC pays — needs explicit financial authorization",
      },
      {
        id: "6_independent_external_seller_compatibility",
        status: "blocked",
        note: "No VERIFIED live erc7710 external seller (D15.3-A)",
      },
    ],
    emergencyShutdown: [
      "Owner UserOp disableDelegation on all active parents",
      "Drain remaining USDC from SA to cold owner EOA",
      "Rotate/discard session delegate key",
      "Take seller fixture offline",
      "Keep product Option B gate CLOSED",
    ],
  };
}
