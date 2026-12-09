/**
 * D15.3-D4D-D Phase B/C — Architecture comparison (offline decision aid).
 * NOT an authorization to migrate or execute publicly.
 */

export const D4DD_ARCHITECTURE_COMPARISON_VERSION =
  "d153d4d-d-architecture-comparison@1" as const;

export type ArchitectureId = "A_erc7710" | "B_eip3009_session_eoa" | "C_permit2" | "D_constrained_executor";

export type NonNegotiableId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export type ArchitectureScorecard = {
  readonly id: ArchitectureId;
  readonly name: string;
  readonly onChainAggregateEnforcement: "YES" | "NO" | "PARTIAL";
  readonly signerCustody: string;
  readonly compromiseExposure: string;
  readonly tokenSource: string;
  readonly revocation: string;
  readonly walletUxDependency: string;
  readonly contractDeployNeeds: string;
  readonly publicFundingNeeds: string;
  readonly sellerOrFacilitatorModification: string;
  readonly independentSellerAvailabilityMeasured: string;
  readonly failsNonNegotiables: readonly NonNegotiableId[];
  readonly mainBlockers: readonly string[];
  readonly sepoliaFeasibility: string;
  readonly mainnetFeasibility: string;
  readonly productionReady: false;
};

export const NON_NEGOTIABLES: Record<NonNegotiableId, string> = {
  1: "Human grants authority before autonomous execution",
  2: "Agent lacks owner private key",
  3: "No per-payment human signature in normal authorized operation",
  4: "Defined token, amount, period, expiry, recipient policy",
  5: "Contract-enforced aggregate limits if claiming on-chain enforcement",
  6: "One-shot payment execution, no uncontrolled retry",
  7: "Verifiable on-chain spending/settlement",
  8: "Explicit revocation or expiration",
  9: "Compatible with independently operated x402 services",
  10: "No seller-side changes where avoidable",
};

export function buildArchitectureScorecards(): readonly ArchitectureScorecard[] {
  return [
    {
      id: "A_erc7710",
      name: "ERC-7710-native x402 (Hybrid + MetaMask facilitator)",
      onChainAggregateEnforcement: "YES",
      signerCustody:
        "Owner signs one Hybrid-bound parent; session delegate is constrained; owner key not used per payment",
      compromiseExposure:
        "Compromised delegate bounded by on-chain caveats (period/target/redeemer/calldata/time)",
      tokenSource: "USDC held by Hybrid SA",
      revocation: "Timestamp expiry + Hybrid UserOp disableDelegation",
      walletUxDependency: "One eth_signTypedData_v4 Gate 2B (owner)",
      contractDeployNeeds: "None new (existing Hybrid + DF)",
      publicFundingNeeds: "Hybrid USDC ≤ period ceiling",
      sellerOrFacilitatorModification:
        "Seller MUST advertise assetTransferMethod=erc7710; facilitator already supports",
      independentSellerAvailabilityMeasured:
        "0 explicit ERC-7710 sellers in measured Sepolia/Mainnet samples",
      failsNonNegotiables: [9, 10],
      mainBlockers: [
        "No independent ERC-7710-advertising sellers found",
        "Building AgentHire seller forbidden as interoperability proof",
      ],
      sepoliaFeasibility: "Technically ready buyer-side; seller ecosystem missing",
      mainnetFeasibility: "Same buyer-side; seller ecosystem missing in sample",
      productionReady: false,
    },
    {
      id: "B_eip3009_session_eoa",
      name: "EIP-3009 with constrained session EOA",
      onChainAggregateEnforcement: "NO",
      signerCustody:
        "Session EOA holds private key in runtime; must NOT be owner key",
      compromiseExposure:
        "If session EOA is funded with USDC, compromise can drain its entire balance — software counters are NOT on-chain aggregate enforcement",
      tokenSource: "USDC must be owned by the EIP-3009 `from` address (session EOA)",
      revocation: "Operational key destruction / empty balance; no Hybrid parent ceiling",
      walletUxDependency: "Optional human funding of session EOA; no per-payment owner signature",
      contractDeployNeeds: "None for standard exact/eip3009",
      publicFundingNeeds: "Fund session EOA USDC (and gas payer separate)",
      sellerOrFacilitatorModification: "Usually none for exact/eip3009 sellers (majority measured)",
      independentSellerAvailabilityMeasured:
        "High among probed 402s (missing method ⇒ eip3009 default)",
      failsNonNegotiables: [5],
      mainBlockers: [
        "Cannot honestly claim contract-enforced periodic aggregate limits",
        "Hybrid ERC-1271 path for from=Hybrid not proven for autonomous session (owner-per-digest would break NN#3)",
      ],
      sepoliaFeasibility: "High seller compatibility; weak on-chain limits",
      mainnetFeasibility: "High seller compatibility; weak on-chain limits",
      productionReady: false,
    },
    {
      id: "C_permit2",
      name: "Permit2 + smart-account/delegated execution",
      onChainAggregateEnforcement: "NO",
      signerCustody:
        "Depends on who is Permit2 owner; Hybrid ERC-1271 ≠ autonomous delegate without unrestricted authority",
      compromiseExposure:
        "Permit2 allowances can be broader than a single payment; spender/witness misconfig is high risk",
      tokenSource: "USDC owned by Permit2 signer/owner",
      revocation: "Permit2 nonce invalidation / allowance clear",
      walletUxDependency: "May require owner signatures for approvals",
      contractDeployNeeds: "None (canonical Permit2)",
      publicFundingNeeds: "Fund owner of USDC",
      sellerOrFacilitatorModification:
        "None if seller offers permit2; measured explicit Permit2 Sepolia ≈ 0",
      independentSellerAvailabilityMeasured:
        "Scarce in measured samples vs EIP-3009",
      failsNonNegotiables: [5, 9],
      mainBlockers: [
        "Permit2 ERC-1271 support ≠ Hybrid session delegate can authorize under ERC-7710 ceiling",
        "Standard x402 Permit2 settlement does not invoke DelegationManager.redeemDelegations",
        "Few/no Permit2 sellers in measured Sepolia set",
      ],
      sepoliaFeasibility: "Low given seller method mix",
      mainnetFeasibility: "Unknown beyond sample; not evidenced as ERC-7710-preserving",
      productionReady: false,
    },
    {
      id: "D_constrained_executor",
      name: "On-chain constrained payment executor (Hybrid redeem → USDC.transfer)",
      onChainAggregateEnforcement: "YES",
      signerCustody: "Session delegate signs leaf under parent caveats",
      compromiseExposure: "Bounded by parent period/targets/calldata",
      tokenSource: "USDC in Hybrid",
      revocation: "disableDelegation + timestamp",
      walletUxDependency: "Gate 2B parent signature",
      contractDeployNeeds: "None new if using existing DF caveats",
      publicFundingNeeds: "Hybrid USDC",
      sellerOrFacilitatorModification:
        "LIKELY — raw USDC Transfer is not an x402 payment unless seller/facilitator accepts that settlement proof",
      independentSellerAvailabilityMeasured:
        "Does not match standard unpaid exact/eip3009 or permit2 requirements without adapter",
      failsNonNegotiables: [9, 10],
      mainBlockers: [
        "Token transfer ≠ x402 fulfillment",
        "Would require seller or facilitator middleware change",
      ],
      sepoliaFeasibility: "Strong controls, weak independent interoperability",
      mainnetFeasibility: "Same",
      productionReady: false,
    },
  ] as const;
}

export function buildDecisionRecommendation(): {
  readonly primary: ArchitectureId;
  readonly fallback: ArchitectureId;
  readonly verdict: "PARTIAL";
  readonly rationale: readonly string[];
  readonly criteriaOrder: readonly string[];
  readonly nextPublicExperiment: string;
  readonly doNotBuildAgentHireSellerAsInteropProof: true;
  readonly noneSatisfiesAllNonNegotiables: true;
} {
  return {
    // Criterion #1 (hire existing independent agents) dominates near-term primary.
    // Architecture B is PARTIAL: it fails NN#5 if marketed as on-chain aggregate enforcement.
    primary: "B_eip3009_session_eoa",
    // Fallback preserves validated Hybrid ERC-7710 path when/if an independent seller advertises erc7710.
    fallback: "A_erc7710",
    verdict: "PARTIAL",
    noneSatisfiesAllNonNegotiables: true,
    criteriaOrder: [
      "1 hire existing independent ERC-8004/x402 agents",
      "2 enforceable limits",
      "3 minimal seller changes",
      "4 current x402 infra",
      "5 credible public Base testnet experiment",
      "6 AgentHire UX fit",
      "7 avoid owner-key custody risk",
      "8 manageable demo-MVP scope",
    ],
    rationale: [
      "No architecture currently satisfies all non-negotiables against measured independent sellers.",
      "Primary B is the only measured path that can hire today's independent exact/eip3009 sellers without seller changes (criteria #1/#3/#4) — but MUST be labeled PARTIAL: funded-balance / app counters are NOT contract-enforced aggregates (fails NN#5 if oversold as on-chain limits).",
      "Fallback A preserves the only measured path with honest on-chain period ceilings (NN#5) and validated Hybrid work — blocked today on NN#9/#10 because independent ERC-7710 sellers were not found (0/83 Sepolia, 0/15 Mainnet measured 402s).",
      "Not sunk-cost ERC-7710: A is fallback for enforceable-limits track, not primary for independent hire.",
      "Not seller-count-only EIP-3009: B is primary only with explicit PARTIAL labeling and no claim of Hybrid-equivalent on-chain period ceilings.",
      "C is rejected as primary/fallback: scarce Permit2 sellers + Hybrid ceiling not preserved on standard Permit2 settlement.",
      "D is rejected: strong controls but token transfer ≠ x402 without seller/facilitator changes.",
    ],
    nextPublicExperiment:
      "Smallest decisive experiment resolving the dual unknown: (Track limits) partner/enable ONE independent Base Sepolia seller to advertise assetTransferMethod=erc7710 against MetaMask facilitator and re-verify unpaid 402 — do NOT build AgentHire seller as interop proof. (Track hireability) if PO accepts PARTIAL NN#5, authorize a separate Gate for a session-EOA EIP-3009 one-shot hire against a Category C seller with hard funded ceiling — no silent fallback from A.",
    doNotBuildAgentHireSellerAsInteropProof: true,
  };
}
