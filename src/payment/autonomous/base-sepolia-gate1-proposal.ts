/**
 * D15.3-C2 — Base Sepolia GATE 1 proposal ONLY (document).
 * Gate 1 = public testnet setup and deployment. NOT permission creation,
 * NOT x402 payment. Providing this grants no authorization.
 */

export const BASE_SEPOLIA_GATE1_PROPOSAL_VERSION =
  "d153c2-base-sepolia-gate1-proposal@1" as const;

export type Gate1Proposal = {
  readonly version: typeof BASE_SEPOLIA_GATE1_PROPOSAL_VERSION;
  readonly authorized: false;
  readonly gate: 1;
  readonly title: "Public testnet setup and deployment only";
  readonly chainId: 84532;
  readonly excludes: readonly string[];
  readonly architectureDistinctions: readonly {
    readonly action: string;
    readonly inGate1: boolean;
    readonly authorizationImplication: string;
  }[];
  readonly contracts: {
    readonly useExistingPublicFrameworkIfAuthenticated: true;
    readonly required: readonly string[];
    readonly mayNeedDeployment: readonly string[];
    readonly verification: string;
  };
  readonly facilitator: {
    readonly provisionalEndpoint: string;
    readonly note: string;
  };
  readonly roles: readonly string[];
  readonly proposedCaps: {
    readonly gasPayingPublicTxs: number;
    readonly ethForGas: string;
    readonly usdcFunding: string;
    readonly smartAccountDeployments: number;
    readonly ownerSignatures: number;
    readonly sessionKeySignatures: number;
    readonly paidX402Attempts: number;
    readonly residualDelegationAuthority: string;
  };
  readonly stopConditions: readonly string[];
  readonly rollbackLimits: readonly string[];
};

export function buildBaseSepoliaGate1Proposal(): Gate1Proposal {
  return {
    version: BASE_SEPOLIA_GATE1_PROPOSAL_VERSION,
    authorized: false,
    gate: 1,
    title: "Public testnet setup and deployment only",
    chainId: 84532,
    excludes: [
      "Owner spending delegation / permission creation (Gate 2)",
      "Paid fixture settlement / x402 payment (Gate 3)",
      "Negative spending-limit tests that spend (Gate 4)",
      "Revocation cleanup of live permissions (Gate 5)",
    ],
    architectureDistinctions: [
      {
        action: "Using existing public MetaMask Delegation Framework contracts",
        inGate1: true,
        authorizationImplication:
          "Read-only address/bytecode verification; no new deploy if authenticated deployments suffice",
      },
      {
        action: "Deploying a Hybrid smart account",
        inGate1: true,
        authorizationImplication:
          "Gas-bearing create; counts against Gate 1 SA deploy + gas caps",
      },
      {
        action: "Deploying / hosting a lab seller server",
        inGate1: true,
        authorizationImplication:
          "Off-chain hosting config; not a chain tx unless a contract seller is required (prefer HTTP fixture)",
      },
      {
        action: "Creating an off-chain signed delegation",
        inGate1: false,
        authorizationImplication: "Gate 2 only",
      },
      {
        action: "Writing delegation state on-chain (disable/register)",
        inGate1: false,
        authorizationImplication: "Later gates; not bundled into Gate 1",
      },
      {
        action: "Making an x402 payment",
        inGate1: false,
        authorizationImplication: "Gate 3+; settlement unproven",
      },
    ],
    contracts: {
      useExistingPublicFrameworkIfAuthenticated: true,
      required: [
        "DelegationManager",
        "EntryPoint",
        "ERC20PeriodTransferEnforcer",
        "ERC20TransferAmountEnforcer",
        "TimestampEnforcer",
        "RedeemerEnforcer / AllowedCalldataEnforcer as used by kit",
        "Base Sepolia USDC (independently verify address read-only)",
      ],
      mayNeedDeployment: [
        "Buyer Hybrid smart account (if no existing lab SA)",
        "Optional lab-only helper contracts — none assumed without PO approval",
      ],
      verification:
        "Read-only eth_getCode + published MetaMask deployment tables / kit environment overrides; do not assume redeploy when authenticated bytecode matches",
    },
    facilitator: {
      provisionalEndpoint:
        "https://tx-sentinel-base-sepolia.api.cx.metamask.io/platform/v2/x402",
      note:
        "Reconfirm read-only before any later financial gate. /supported ≠ settlement. Pin host + signer addresses for the duration of an authorized operation. C1 reconfirm: reachable, ERC-7710 advertised, SDK prod signer match.",
    },
    roles: [
      "Deployment signer EOA (gas)",
      "Smart-account owner EOA",
      "Session/delegate key (created in Gate 2 — not used to spend in Gate 1)",
      "Lab seller fixture host identity",
      "Facilitator (public MetaMask api — observed only in Gate 1)",
    ],
    proposedCaps: {
      gasPayingPublicTxs: 3,
      ethForGas: "0.01",
      usdcFunding: "0 (Gate 1 — no USDC funding)",
      smartAccountDeployments: 1,
      ownerSignatures: 2,
      sessionKeySignatures: 0,
      paidX402Attempts: 0,
      residualDelegationAuthority:
        "None created in Gate 1 — no residual parent/leaf authority expected",
    },
    stopConditions: [
      "Wrong chain id",
      "Unverified USDC or framework bytecode",
      "Unexpected contract deploy beyond approved inventory",
      "Facilitator endpoint/signer drift vs pinned candidate",
      "Any request to create delegation or pay inside Gate 1",
      "Gas exceeding proposed ETH cap",
      "Ambiguous timeout / stuck deploy",
    ],
    rollbackLimits: [
      "Do not automatically retry deploys",
      "Document deployed addresses; abandon unused SA if misconfigured",
      "No permission revoke needed if Gate 1 creates no delegations",
    ],
  };
}
