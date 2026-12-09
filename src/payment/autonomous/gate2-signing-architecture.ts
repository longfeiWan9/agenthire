/**
 * D15.3-D4A — Recommended Gate 2 signing architecture (offline evidence).
 * NO signature request, wallet popup, UserOp, or public tx in this module.
 */

import {
  GATE2_CHAIN_ID,
  GATE2_DELEGATION_MANAGER,
  GATE2_HYBRID_SA,
  GATE2_OWNER_EOA,
} from "./gate2-identities.ts";
import { GATE2_PRESIGNATURE_GUARANTEES } from "./gate2-envelope-guards.ts";

export const GATE2_SIGNING_ARCHITECTURE_VERSION =
  "d153d4a-gate2-signing-architecture@1" as const;

export type Gate2SigningArchitecture = {
  readonly version: typeof GATE2_SIGNING_ARCHITECTURE_VERSION;
  readonly authorized: false;
  readonly recommendedDesign: {
    readonly name: "hybrid-delegator-offchain-eip712";
    readonly status: "RECOMMENDED_FOR_GATE2";
    readonly steps: readonly string[];
    readonly requiresUserOperationToCreate: false;
    readonly requiresEip7702: false;
    readonly requiresPublicTxToCreate: false;
    readonly ownerSignsAs: "EOA connected in MetaMask";
    readonly typedDataDelegator: typeof GATE2_HYBRID_SA;
    readonly verifyingContract: typeof GATE2_DELEGATION_MANAGER;
    readonly chainId: typeof GATE2_CHAIN_ID;
    readonly hybridValidation: string;
    readonly metamaskMethods: readonly string[];
    readonly userReviewSurface: string;
  };
  readonly alternativesEvaluated: readonly {
    readonly name: string;
    readonly status: "BLOCKED" | "NOT_SELECTED";
    readonly reason: string;
  }[];
  readonly feasibility: {
    readonly ownerCanAuthorizeHybridAsDelegator: true;
    readonly evidence: string;
    readonly erc4337UserOpRequiredForCreate: false;
    readonly erc4337UserOpRequiredForRevokeLater: true;
    readonly offchainEip712Without7702: true;
    readonly ethSignTypedDataV4ExposesReviewFields: true;
    readonly accountAbstractionChanges: string;
  };
  readonly guarantees: typeof GATE2_PRESIGNATURE_GUARANTEES;
  readonly stopConditions: readonly string[];
};

/**
 * Select Gate 2 signing design from implementable SDK evidence
 * (Hybrid signDelegation → owner EOA eth_signTypedData_v4; DM domain).
 */
export function buildGate2SigningArchitecture(): Gate2SigningArchitecture {
  return {
    version: GATE2_SIGNING_ARCHITECTURE_VERSION,
    authorized: false,
    recommendedDesign: {
      name: "hybrid-delegator-offchain-eip712",
      status: "RECOMMENDED_FOR_GATE2",
      steps: [
        `1. Confirm eth_getCode(${GATE2_OWNER_EOA})==0x and Hybrid ${GATE2_HYBRID_SA} bytecode present (read-only).`,
        "2. Build unsigned createDelegation with Hybrid as `from`/delegator using smart-accounts-kit + Base Sepolia environment.",
        "3. Show AgentHire human permission preview (never claim Active).",
        "4. Run validateGate2AuthorizationEnvelope fail-closed checks.",
        `5. Request ONLY eth_signTypedData_v4 from owner EOA ${GATE2_OWNER_EOA} with domain verifyingContract=${GATE2_DELEGATION_MANAGER}, message.delegator=${GATE2_HYBRID_SA}.`,
        "6. Persist signed material as Prepared/Signed locally — do not broadcast; Gate 2B+ separately authorized.",
      ],
      requiresUserOperationToCreate: false,
      requiresEip7702: false,
      requiresPublicTxToCreate: false,
      ownerSignsAs: "EOA connected in MetaMask",
      typedDataDelegator: GATE2_HYBRID_SA,
      verifyingContract: GATE2_DELEGATION_MANAGER,
      chainId: GATE2_CHAIN_ID,
      hybridValidation:
        "MetaMask HybridDeleGator validates the owner EOA signature via ERC-1271 isValidSignature over the DelegationManager EIP-712 hash. An EOA signature whose typed-data.delegator is the owner EOA itself is NOT a Hybrid permission.",
      metamaskMethods: ["eth_signTypedData_v4"],
      userReviewSurface:
        "AgentHire Gate 2 preview panel + MetaMask typed-data confirmation. App must not rely on eth_sendTransaction review.",
    },
    alternativesEvaluated: [
      {
        name: "eth_sendTransaction deploy/redeem path (D3B class)",
        status: "BLOCKED",
        reason:
          "MetaMask smart-account mode can rewrite submission into EIP-7702 redeemDelegations; app cannot reliably pre-inspect. D3B demonstrated owner-EOA-as-delegator substitution.",
      },
      {
        name: "Owner-EOA-as-delegator off-chain EIP-712",
        status: "BLOCKED",
        reason:
          "Violates Gate 2 architecture: Hybrid SA must be the ERC-7710 delegator; owner is controller only.",
      },
      {
        name: "ERC-4337 UserOperation to create the parent permission",
        status: "NOT_SELECTED",
        reason:
          "SDK Hybrid signDelegation creates an off-chain signed delegation without a UserOp. UserOps remain for later disableDelegation / on-chain actions, not for Gate 2A create-sign.",
      },
      {
        name: "EIP-3009 / Permit2 payment fallback",
        status: "BLOCKED",
        reason: "Hard-disabled for Gate 2 scope (G5).",
      },
    ],
    feasibility: {
      ownerCanAuthorizeHybridAsDelegator: true,
      evidence:
        "smart-accounts-kit toMetaMaskSmartAccount(Hybrid).signDelegation signs EIP-712 Delegation typed data via the configured EOA signer with verifyingContract=DelegationManager; createDelegation(from=Hybrid) sets message.delegator to the Hybrid address. Lab parent-permission.ts already uses this path offline on Anvil.",
      erc4337UserOpRequiredForCreate: false,
      erc4337UserOpRequiredForRevokeLater: true,
      offchainEip712Without7702: true,
      ethSignTypedDataV4ExposesReviewFields: true,
      accountAbstractionChanges:
        "Signing surface is still the owner EOA key, but cryptographic authority is attributed to the Hybrid SA (ERC-1271). Submission of UserOps (later gates) uses EntryPoint with sender=Hybrid — distinct from Gate 2A off-chain sign.",
    },
    guarantees: GATE2_PRESIGNATURE_GUARANTEES,
    stopConditions: [
      "Any attempt to enable MetaMask smart-account / EIP-7702 for Gate 2",
      "Any eth_sendTransaction during permission authorization",
      "Typed-data delegator ≠ Hybrid SA",
      "Owner code nonempty",
      "Envelope guard failure",
      "Proceeding to Gate 2B without separate PO authorization",
    ],
  };
}
