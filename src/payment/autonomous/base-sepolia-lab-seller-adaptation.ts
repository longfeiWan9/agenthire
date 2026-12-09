/**
 * D15.3-D4D-B — AgentHire-controlled Base Sepolia LAB seller adaptation.
 *
 * Level taxonomy (do not collapse):
 *  1 local fixture compatibility
 *  2 publicly deployed seller availability
 *  3 public facilitator compatibility
 *  4 actual successful public settlement
 *
 * This module prepares Level-1 shape + Level-2/3 deployment approval inputs.
 * It does NOT deploy, host, or claim Levels 2–4.
 */

import { type Address, getAddress } from "viem";
import {
  GATE2_CHAIN_ID,
  GATE2_NETWORK,
  GATE2_USDC,
  GATE2_USDC_DECIMALS,
} from "./gate2-identities.ts";

/** MetaMask Base Sepolia prod facilitator EOAs (reconfirm at sign-time). */
export const BASE_SEPOLIA_LAB_SELLER_REDEEMERS = [
  "0xB01caEa8c6C47bbf4F4b4c5080Ca642043359C2E",
  "0xB42F812A44c22cc6b861478900401ee759EbEAD6",
  "0xC066ac5D385419B1A8c43A0E146fA439837a8B8c",
] as const satisfies readonly Address[];

export const BASE_SEPOLIA_LAB_SELLER_LABEL =
  "AgentHire-controlled Base Sepolia ERC-7710 lab seller" as const;

export const BASE_SEPOLIA_LAB_SELLER_ADAPTATION_VERSION =
  "d153d4d-b-lab-seller-adaptation@1" as const;

/** Must never be reused as Base Sepolia lab payTo (Mainnet Agent402 recipient). */
export const FORBIDDEN_MAINNET_AGENT402_PAYTO =
  "0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0" as const;

/** Local Anvil fixture recipient — not a Base Sepolia controlled address. */
export const LOCAL_LAB_FIXTURE_PAYTO =
  "0x00000000000000000000000000000000000000A4" as const;

export const METAMASK_BASE_SEPOLIA_FACILITATOR_HOST =
  "https://tx-sentinel-base-sepolia.api.cx.metamask.io/platform/v2/x402" as const;

export type SellerCompatibilityLevel =
  | "1_local_fixture"
  | "2_public_seller_deployed"
  | "3_public_facilitator"
  | "4_public_settlement";

export type BaseSepoliaLabSellerChallengeDraft = {
  readonly label: typeof BASE_SEPOLIA_LAB_SELLER_LABEL;
  readonly x402Version: 2;
  readonly scheme: "exact";
  readonly network: typeof GATE2_NETWORK;
  readonly chainId: typeof GATE2_CHAIN_ID;
  readonly asset: typeof GATE2_USDC;
  readonly decimals: typeof GATE2_USDC_DECIMALS;
  readonly amountAtomic: string;
  readonly payTo: Address | null;
  readonly payToStatus: "UNRESOLVED" | "PINNED";
  readonly maxTimeoutSeconds: number;
  readonly extra: {
    readonly assetTransferMethod: "erc7710";
    readonly facilitatorAddresses: readonly Address[];
    readonly labFixtureLabel: typeof BASE_SEPOLIA_LAB_SELLER_LABEL;
    readonly agentHireControlled: true;
    readonly notIndependentProvider: true;
  };
};

/**
 * Build a Base Sepolia–shaped unpaid challenge draft for offline review.
 * payTo stays null until PO confirms a controlled recipient.
 */
export function buildBaseSepoliaLabSellerChallengeDraft(input: {
  readonly amountAtomic: bigint;
  readonly payTo?: Address | null;
  readonly facilitatorAddresses?: readonly Address[];
}): BaseSepoliaLabSellerChallengeDraft {
  const payTo = input.payTo ? getAddress(input.payTo) : null;
  if (
    payTo &&
    payTo.toLowerCase() === FORBIDDEN_MAINNET_AGENT402_PAYTO.toLowerCase()
  ) {
    throw new Error(
      "Refusing Mainnet Agent402 payTo as Base Sepolia lab seller recipient",
    );
  }
  if (
    payTo &&
    payTo.toLowerCase() === LOCAL_LAB_FIXTURE_PAYTO.toLowerCase()
  ) {
    throw new Error(
      "Refusing local Anvil fixture payTo as Base Sepolia lab seller recipient",
    );
  }

  return {
    label: BASE_SEPOLIA_LAB_SELLER_LABEL,
    x402Version: 2,
    scheme: "exact",
    network: GATE2_NETWORK,
    chainId: GATE2_CHAIN_ID,
    asset: GATE2_USDC,
    decimals: GATE2_USDC_DECIMALS,
    amountAtomic: input.amountAtomic.toString(),
    payTo,
    payToStatus: payTo ? "PINNED" : "UNRESOLVED",
    maxTimeoutSeconds: 60,
    extra: {
      assetTransferMethod: "erc7710",
      facilitatorAddresses: (
        input.facilitatorAddresses ?? BASE_SEPOLIA_LAB_SELLER_REDEEMERS
      ).map((a) => getAddress(a)),
      labFixtureLabel: BASE_SEPOLIA_LAB_SELLER_LABEL,
      agentHireControlled: true,
      notIndependentProvider: true,
    },
  };
}

export function assessLabSellerCompatibilityLevels(input: {
  readonly localFixtureEmitsSepoliaShape: boolean;
  readonly publicSellerDeployed: boolean;
  readonly publicFacilitatorErc7710Reachable: boolean;
  readonly publicSettlementSucceeded: boolean;
}): Record<
  SellerCompatibilityLevel,
  { readonly claimed: boolean; readonly note: string }
> {
  return {
    "1_local_fixture": {
      claimed: input.localFixtureEmitsSepoliaShape,
      note: "Local HTTP fixture can emit eip155:84532 / USDC / erc7710 challenge shape",
    },
    "2_public_seller_deployed": {
      claimed: input.publicSellerDeployed,
      note: "Requires PO-approved public host + confirmed payTo — NOT claimed from local tests",
    },
    "3_public_facilitator": {
      claimed: input.publicFacilitatorErc7710Reachable,
      note: "MetaMask /supported reachability ≠ seller interoperability proof",
    },
    "4_public_settlement": {
      claimed: input.publicSettlementSucceeded,
      note: "Actual Base Sepolia x402 settle under Hybrid delegation — Gate 4; NOT claimed here",
    },
  };
}

export function describeMinimumAdaptationFromLocalFixture(): {
  readonly source: "src/payment/erc7710-lab/seller-fixture.ts";
  readonly changes: readonly string[];
  readonly unchanged: readonly string[];
  readonly forbidden: readonly string[];
} {
  return {
    source: "src/payment/erc7710-lab/seller-fixture.ts",
    changes: [
      "network: eip155:31337 → eip155:84532",
      "asset: mock lab token → Circle Base Sepolia USDC",
      "payTo: fixture 0x…00A4 → PO-confirmed AgentHire-controlled recipient (never invent)",
      "facilitatorAddresses: local anvil facilitator → MetaMask Base Sepolia prod trio",
      "payment-response networkId → eip155:84532 after real settle",
      "settle path: local-facilitator → MetaMask public facilitator (Gate 4 only)",
      "idempotency: persist payment-intent keys; fail closed on ambiguous duplicates",
    ],
    unchanged: [
      "scheme exact",
      "extra.assetTransferMethod=erc7710 required",
      "HTTP 402 unpaid challenge shape",
      "no fulfillment if verify fails",
      "never return success without settlement evidence",
      "label must remain AgentHire-controlled lab seller (not independent provider)",
    ],
    forbidden: [
      "Reuse Mainnet Agent402 payTo",
      "Reuse local Anvil LAB_PAY_TO on public chain",
      "Present local Anvil settlement as public success",
      "Deploy/host without separate PO approval package",
    ],
  };
}
