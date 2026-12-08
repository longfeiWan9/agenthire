/**
 * D15.3-C1 — Base Sepolia lab pilot decision package (PROPOSAL ONLY).
 * NOT authorized. NO deploy / funding / payment / public write.
 */

export const BASE_SEPOLIA_PILOT_PACKAGE_VERSION =
  "d153c1-base-sepolia-pilot-package@1" as const;

export type PilotApprovalGate = {
  readonly id:
    | "public-testnet-setup"
    | "permission-creation"
    | "paid-fixture-settlement"
    | "negative-spending-limit-tests"
    | "revocation-and-cleanup";
  readonly title: string;
  readonly requiresSeparatePoApproval: true;
  readonly bundledWithOthers: false;
  readonly description: string;
};

export type BaseSepoliaPilotPackage = {
  readonly version: typeof BASE_SEPOLIA_PILOT_PACKAGE_VERSION;
  readonly authorized: false;
  readonly chainId: 84532;
  readonly networkLabel: "Base Sepolia";
  readonly architecture: {
    readonly buyer: string;
    readonly seller: string;
    readonly facilitator: string;
    readonly token: string;
    readonly smartAccount: string;
    readonly owner: string;
    readonly delegate: string;
  };
  readonly prerequisites: readonly string[];
  readonly proposedExposure: {
    readonly maxUsdcTransferredHuman: string;
    readonly maxUsdcFundedHuman: string;
    readonly maxPaidAttempts: number;
    readonly maxTotalTxCount: number;
    readonly gasBudgetEth: string;
    readonly deploymentLimit: string;
    readonly ownerSignaturesMax: number;
    readonly delegateSignaturesMax: number;
    readonly note: string;
  };
  readonly recommendedPolicy: {
    readonly parentMaxUsdcHuman: string;
    readonly periodDurationSeconds: number;
    readonly expirySeconds: number;
    readonly perPaymentMaxUsdcHuman: string;
    readonly allowedRecipient: string;
    readonly allowedFacilitator: string;
    readonly revocationProcedure: string;
  };
  readonly stopConditions: readonly string[];
  readonly gates: readonly PilotApprovalGate[];
  readonly requiredEvidence: readonly string[];
  readonly emergencyControls: readonly string[];
  readonly truthfulScope: {
    readonly sellerIsAgentHireLabFixture: true;
    readonly notThirdPartyMarketplaceAdoption: true;
    readonly sepoliaSuccessIsNotErc8004Adoption: true;
  };
  readonly facilitatorCandidate: {
    readonly endpoint: string;
    readonly note: string;
  };
  readonly usdcAddressVerification: {
    readonly status: "must-independently-verify-read-only";
    readonly doNotReuseHistoricalApprovals: true;
  };
};

export function buildBaseSepoliaPilotPackage(): BaseSepoliaPilotPackage {
  return {
    version: BASE_SEPOLIA_PILOT_PACKAGE_VERSION,
    authorized: false,
    chainId: 84532,
    networkLabel: "Base Sepolia",
    architecture: {
      buyer: "AgentHire lab buyer smart account (owner-controlled Hybrid SA)",
      seller: "AgentHire lab fixture seller (NOT Agent402 / independent marketplace)",
      facilitator:
        "Provisional: Base Sepolia MetaMask api x402 endpoint (settlement unproven)",
      token: "Base Sepolia USDC — independently verify address read-only before any use",
      smartAccount: "MetaMask Hybrid Delegation smart account",
      owner: "EOA owner of the smart account (authentic UserOp revocation)",
      delegate: "Session / redeem delegate identity scoped by caveats",
    },
    prerequisites: [
      "Smart-account setup on Base Sepolia (deploy gate separate)",
      "Owner wallet + gas funding (funding gate separate; smallest practical)",
      "Server config for lab fixture seller only",
      "Seller fixture availability confirmed",
      "Key custody plan for owner / delegate / server secrets",
      "Independent read-only verification of USDC token address",
      "Facilitator endpoint reconfirmed immediately before any financial op (must not change mid-op)",
    ],
    proposedExposure: {
      maxUsdcTransferredHuman: "0.01",
      maxUsdcFundedHuman: "0.01",
      maxPaidAttempts: 5,
      maxTotalTxCount: 5,
      gasBudgetEth: "0.005",
      deploymentLimit: "only contracts required for the approved gate; no unplanned deploys",
      ownerSignaturesMax: 8,
      delegateSignaturesMax: 8,
      note:
        "B2's 0.01 USDC / ~5 tx is a PROPOSAL ONLY — NOT authorized. Do not reuse historical approvals. Separate limits for funding, approvals, and deployment.",
    },
    recommendedPolicy: {
      parentMaxUsdcHuman: "0.01",
      periodDurationSeconds: 86_400,
      expirySeconds: 86_400,
      perPaymentMaxUsdcHuman: "0.002",
      allowedRecipient: "lab fixture payTo only (pin before gate 3)",
      allowedFacilitator:
        "MetaMask Base Sepolia api endpoint + SDK-matching facilitator addresses",
      revocationProcedure:
        "Owner-signed ERC-4337 UserOp → EntryPoint.handleOps → DelegationManager.disableDelegation; verify inactive before UI Revoked",
    },
    stopConditions: [
      "Unexpected facilitator config or endpoint change mid-operation",
      "Wrong chain / token / payee",
      "Invalid delegation permissions",
      "Parent budget bypass observed",
      "Revocation failure",
      "Unverified settlement",
      "Unexpected extra signature request",
      "Unplanned contract deployment",
      "Ambiguous timeout",
      "Excess gas beyond budget",
      "Unexpected allowance / residual authority after cleanup",
      "No automatic retries",
    ],
    gates: [
      {
        id: "public-testnet-setup",
        title: "1 — Public testnet setup / deployment",
        requiresSeparatePoApproval: true,
        bundledWithOthers: false,
        description:
          "Deploy/configure lab contracts and accounts on Base Sepolia. No permission creation or payments in this gate.",
      },
      {
        id: "permission-creation",
        title: "2 — Permission creation",
        requiresSeparatePoApproval: true,
        bundledWithOthers: false,
        description:
          "Create one managed periodic parent with pinned caveats. No paid settlement in this gate.",
      },
      {
        id: "paid-fixture-settlement",
        title: "3 — Paid fixture settlement",
        requiresSeparatePoApproval: true,
        bundledWithOthers: false,
        description:
          "Single controlled paid lab-fixture settlement under the parent. Stop on any anomaly.",
      },
      {
        id: "negative-spending-limit-tests",
        title: "4 — Negative spending-limit tests",
        requiresSeparatePoApproval: true,
        bundledWithOthers: false,
        description:
          "Prove over-limit / period / leaf rejections on-chain. No budget increases via stacked parents.",
      },
      {
        id: "revocation-and-cleanup",
        title: "5 — Revocation and cleanup",
        requiresSeparatePoApproval: true,
        bundledWithOthers: false,
        description:
          "Owner revoke, verify residual authority cleared, record final balances and permission state.",
      },
    ],
    requiredEvidence: [
      "Explorer links for every public tx",
      "Contract addresses (SA, DelegationManager, enforcers, token)",
      "Token transfer logs",
      "Delegation hashes",
      "Parent enforcement proof",
      "On-chain rejection proof",
      "Revocation proof",
      "Seller and facilitator responses",
      "Final token balances",
      "Final permission state",
    ],
    emergencyControls: [
      "Stop all further gates immediately",
      "Owner revoke managed parent via UserOp path",
      "Do not retry failed financial ops automatically",
      "Preserve logs and do not claim irrevocability",
      "Treat residual allowances as open until verified cleared",
    ],
    truthfulScope: {
      sellerIsAgentHireLabFixture: true,
      notThirdPartyMarketplaceAdoption: true,
      sepoliaSuccessIsNotErc8004Adoption: true,
    },
    facilitatorCandidate: {
      endpoint:
        "https://tx-sentinel-base-sepolia.api.cx.metamask.io/platform/v2/x402",
      note:
        "/supported advertisement is not settlement proof. Reconfirm signers vs SDK prod constants before any paid op. Facilitator must not change during a financial operation.",
    },
    usdcAddressVerification: {
      status: "must-independently-verify-read-only",
      doNotReuseHistoricalApprovals: true,
    },
  };
}
