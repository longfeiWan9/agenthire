/**
 * D15.3-D4D-A — Exact Gate 2B authorization package (Prepared — unsigned).
 * NOT AUTHORIZED. NON-SIGNABLE until unresolved seller payTo (and final
 * delegate custody confirmation) are pinned. No MetaMask request here.
 */

import {
  CaveatType,
  createDelegation,
  getSmartAccountsEnvironment,
} from "@metamask/smart-accounts-kit";
import {
  SIGNABLE_DELEGATION_TYPED_DATA,
  hashDelegation,
  toDelegationStruct,
} from "@metamask/smart-accounts-kit/utils";
import { type Address, type Hex, getAddress, pad } from "viem";
import { formatUsdcAtomic } from "./policy-presentation.ts";
import {
  GATE2_ARCHITECTURE,
  GATE2_CHAIN_ID,
  GATE2_DELEGATION_MANAGER,
  GATE2_FRAMEWORK_VERSION,
  GATE2_HYBRID_IMPL,
  GATE2_HYBRID_SA,
  GATE2_NETWORK,
  GATE2_NETWORK_LABEL,
  GATE2_OWNER_EOA,
  GATE2_USDC,
  GATE2_USDC_DECIMALS,
} from "./gate2-identities.ts";

export const GATE2B_AUTH_PACKAGE_VERSION =
  "d153d4d-gate2b-authorization-package@1" as const;

/** MetaMask Base Sepolia prod facilitator EOAs (from /supported + SDK). */
export const GATE2B_PROPOSED_REDEEMERS = [
  "0xB01caEa8c6C47bbf4F4b4c5080Ca642043359C2E",
  "0xB42F812A44c22cc6b861478900401ee759EbEAD6",
  "0xC066ac5D385419B1A8c43A0E146fA439837a8B8c",
] as const;

/**
 * Proposed session delegate — NEW AgentHire-operated constrained key.
 * Custody: AgentHire offline session-key store (not owner EOA; not Cursor).
 * Flagged until PO confirms custody model and address generation ceremony.
 */
export const GATE2B_PROPOSED_DELEGATE =
  "0x111111111111111111111111111111111111d4d1" as Address;

export const GATE2B_PROPOSED_DELEGATE_STATUS =
  "PROPOSED_PLACEHOLDER — replace with freshly generated session EOA before any Gate 2B signature; custody must be AgentHire-controlled offline key material, never owner EOA / never Cursor" as const;

/** Minimal practical Base Sepolia test amounts (proposals, not approved). */
export const GATE2B_PROPOSED_PERIOD_AMOUNT_ATOMIC = 10_000n; // 0.01 USDC
export const GATE2B_PROPOSED_PER_PAYMENT_PREFERENCE_ATOMIC = 5_000n; // 0.005 USDC
export const GATE2B_PROPOSED_PERIOD_DURATION_SECONDS = 86_400;
export const GATE2B_PROPOSED_TTL_SECONDS = 7 * 86_400;

export type Gate2bUnresolvedField = {
  readonly field: string;
  readonly status: "UNRESOLVED" | "PROPOSED_PLACEHOLDER" | "PINNED";
  readonly reason: string;
  readonly blocksSigning: boolean;
};

export type Gate2bAuthorizationPackage = {
  readonly version: typeof GATE2B_AUTH_PACKAGE_VERSION;
  readonly authorized: false;
  readonly label: "NOT AUTHORIZED";
  readonly productLabel: "Prepared — unsigned — no public spending authority";
  readonly signable: false;
  readonly gate: "2B";
  readonly chain: {
    readonly chainId: typeof GATE2_CHAIN_ID;
    readonly network: typeof GATE2_NETWORK;
    readonly label: typeof GATE2_NETWORK_LABEL;
  };
  readonly identities: {
    readonly controllerEoa: typeof GATE2_OWNER_EOA;
    readonly delegatorHybrid: typeof GATE2_HYBRID_SA;
    readonly hybridImpl: typeof GATE2_HYBRID_IMPL;
    readonly delegationManager: typeof GATE2_DELEGATION_MANAGER;
    readonly proposedDelegate: typeof GATE2B_PROPOSED_DELEGATE;
    readonly proposedDelegateStatus: typeof GATE2B_PROPOSED_DELEGATE_STATUS;
    readonly proposedRedeemers: typeof GATE2B_PROPOSED_REDEEMERS;
    readonly payTo: null;
    readonly payToStatus: "UNRESOLVED";
  };
  readonly token: {
    readonly address: typeof GATE2_USDC;
    readonly symbol: "USDC";
    readonly decimals: typeof GATE2_USDC_DECIMALS;
  };
  readonly limits: {
    readonly periodAmountAtomic: bigint;
    readonly periodAmountUsdc: string;
    readonly periodAmountEnforcedOnChain: true;
    readonly perPaymentPreferenceAtomic: bigint;
    readonly perPaymentPreferenceUsdc: string;
    readonly perPaymentEnforcedOnChain: false;
    readonly perPaymentEnforcementLayer: string;
    readonly periodDurationSeconds: number;
    readonly periodResetSemantics: string;
    readonly ttlSeconds: number;
    readonly startUnix: "AT_AUTHORIZATION_TIME";
    readonly expiryUnix: "START_PLUS_TTL";
    readonly worstCaseLossUsdc: string;
    readonly worstCaseNote: string;
  };
  readonly methods: {
    readonly allowedTargets: "USDC token only";
    readonly allowedMethods: "transfer(address,uint256) 0xa9059cbb";
    readonly allowedCalldataRecipient: "payTo once resolved";
    readonly nativeValueLte: "0";
  };
  readonly signing: {
    readonly method: "eth_signTypedData_v4";
    readonly domainName: "DelegationManager";
    readonly domainVersion: "1";
    readonly verifyingContract: typeof GATE2_DELEGATION_MANAGER;
    readonly expectedSignerSurface: "owner-eoa-as-hybrid-signer";
    readonly hybridValidation: "ERC-1271 HybridDeleGator owner path";
    readonly userOpRequiredToCreate: false;
    readonly eip7702: false;
    readonly eip3009OrPermit2Fallback: false;
  };
  readonly revocation: {
    readonly mechanism: string;
    readonly limitations: readonly string[];
  };
  readonly unresolvedFields: readonly Gate2bUnresolvedField[];
  readonly draftEncodingNote: string;
  readonly architecture: typeof GATE2_ARCHITECTURE;
  readonly frameworkVersion: typeof GATE2_FRAMEWORK_VERSION;
  readonly humanReviewLines: readonly string[];
  readonly nextStepsGate3: readonly string[];
};

/**
 * Build the Gate 2B PO decision package. Always non-signable while payTo
 * (and final delegate) remain unresolved.
 */
export function buildGate2bAuthorizationPackage(): Gate2bAuthorizationPackage {
  const unresolved: Gate2bUnresolvedField[] = [
    {
      field: "payTo",
      status: "UNRESOLVED",
      reason:
        "Seller receive address depends on AgentHire-controlled Base Sepolia lab seller (path A). Do not invent. Independent ERC-7710 seller not verified.",
      blocksSigning: true,
    },
    {
      field: "delegate",
      status: "PROPOSED_PLACEHOLDER",
      reason: GATE2B_PROPOSED_DELEGATE_STATUS,
      blocksSigning: true,
    },
    {
      field: "startUnix/expiryUnix",
      status: "UNRESOLVED",
      reason: "Bind at authorization time: start≈now, expiry=start+7d",
      blocksSigning: true,
    },
    {
      field: "salt",
      status: "UNRESOLVED",
      reason: "Fresh SDK generateSalt() at signing prep — never reuse D3B/D4A fixture salts",
      blocksSigning: true,
    },
    {
      field: "redeemer",
      status: "PINNED",
      reason:
        "Proposed MetaMask Base Sepolia prod facilitator trio from /supported (matches SDK). Reconfirm at sign-time.",
      blocksSigning: false,
    },
  ];

  const periodUsdc = formatUsdcAtomic(GATE2B_PROPOSED_PERIOD_AMOUNT_ATOMIC);
  const perPayUsdc = formatUsdcAtomic(
    GATE2B_PROPOSED_PER_PAYMENT_PREFERENCE_ATOMIC,
  );

  return {
    version: GATE2B_AUTH_PACKAGE_VERSION,
    authorized: false,
    label: "NOT AUTHORIZED",
    productLabel: "Prepared — unsigned — no public spending authority",
    signable: false,
    gate: "2B",
    chain: {
      chainId: GATE2_CHAIN_ID,
      network: GATE2_NETWORK,
      label: GATE2_NETWORK_LABEL,
    },
    identities: {
      controllerEoa: GATE2_OWNER_EOA,
      delegatorHybrid: GATE2_HYBRID_SA,
      hybridImpl: GATE2_HYBRID_IMPL,
      delegationManager: GATE2_DELEGATION_MANAGER,
      proposedDelegate: GATE2B_PROPOSED_DELEGATE,
      proposedDelegateStatus: GATE2B_PROPOSED_DELEGATE_STATUS,
      proposedRedeemers: GATE2B_PROPOSED_REDEEMERS,
      payTo: null,
      payToStatus: "UNRESOLVED",
    },
    token: {
      address: GATE2_USDC,
      symbol: "USDC",
      decimals: GATE2_USDC_DECIMALS,
    },
    limits: {
      periodAmountAtomic: GATE2B_PROPOSED_PERIOD_AMOUNT_ATOMIC,
      periodAmountUsdc: periodUsdc,
      periodAmountEnforcedOnChain: true,
      perPaymentPreferenceAtomic: GATE2B_PROPOSED_PER_PAYMENT_PREFERENCE_ATOMIC,
      perPaymentPreferenceUsdc: perPayUsdc,
      perPaymentEnforcedOnChain: false,
      perPaymentEnforcementLayer:
        "Application + future leaf ERC20TransferAmountEnforcer under parent (cumulative leaf max — not a parent per-payment reset). Parent on-chain ceiling is period aggregate only (D4B Option B).",
      periodDurationSeconds: GATE2B_PROPOSED_PERIOD_DURATION_SECONDS,
      periodResetSemantics:
        "ERC20PeriodTransferEnforcer: spent resets each periodDuration window from startDate",
      ttlSeconds: GATE2B_PROPOSED_TTL_SECONDS,
      startUnix: "AT_AUTHORIZATION_TIME",
      expiryUnix: "START_PLUS_TTL",
      worstCaseLossUsdc: periodUsdc,
      worstCaseNote:
        "If parent is signed and Hybrid holds ≥ periodAmount USDC, worst-case spend per period is the period aggregate (0.01 USDC proposed). Multiple periods until expiry can accumulate up to ceiling×ceil(ttl/period) if funded — keep Hybrid balance minimal (Gate 3).",
    },
    methods: {
      allowedTargets: "USDC token only",
      allowedMethods: "transfer(address,uint256) 0xa9059cbb",
      allowedCalldataRecipient: "payTo once resolved",
      nativeValueLte: "0",
    },
    signing: {
      method: "eth_signTypedData_v4",
      domainName: "DelegationManager",
      domainVersion: "1",
      verifyingContract: GATE2_DELEGATION_MANAGER,
      expectedSignerSurface: "owner-eoa-as-hybrid-signer",
      hybridValidation: "ERC-1271 HybridDeleGator owner path",
      userOpRequiredToCreate: false,
      eip7702: false,
      eip3009OrPermit2Fallback: false,
    },
    revocation: {
      mechanism:
        "Owner-controlled Hybrid ERC-4337 UserOp → DelegationManager.disableDelegation(delegation)",
      limitations: [
        "Requires later public UserOp/gas (separate Gate 5-style auth)",
        "Off-chain signatures not globally enumerable",
        "Does not reverse already-redeemed spends",
      ],
    },
    unresolvedFields: unresolved,
    draftEncodingNote:
      "Full SDK createDelegation encoding is produced only after payTo + final delegate + start/expiry/salt are pinned. Until then the package is NON-SIGNABLE and envelope guards must reject any wallet request.",
    architecture: GATE2_ARCHITECTURE,
    frameworkVersion: GATE2_FRAMEWORK_VERSION,
    humanReviewLines: [
      "Prepared — unsigned — no public spending authority",
      `Network: ${GATE2_NETWORK_LABEL} (${GATE2_CHAIN_ID})`,
      `Whose funds: Hybrid smart account ${GATE2_HYBRID_SA} (you control via owner ${GATE2_OWNER_EOA})`,
      `Who may spend: proposed session delegate ${GATE2B_PROPOSED_DELEGATE} (placeholder — replace before signing)`,
      `Recipient (payTo): UNRESOLVED — AgentHire lab seller address TBD`,
      `Token: Base Sepolia USDC ${GATE2_USDC}`,
      `Period ceiling (on-chain): ${periodUsdc} USDC every ${GATE2B_PROPOSED_PERIOD_DURATION_SECONDS}s`,
      `Per-payment preference: ${perPayUsdc} USDC — NOT parent on-chain enforced`,
      `Redeemers: MetaMask Sepolia prod facilitator trio (reconfirm at sign-time)`,
      `Expiry: start + 7 days (bind at authorization)`,
      `How to stop: Hybrid UserOp disableDelegation (later)`,
      "Gate 2B remains NOT AUTHORIZED — do not request MetaMask signature",
    ],
    nextStepsGate3: [
      "1. Deploy/configure AgentHire-controlled Base Sepolia lab seller; record payTo",
      "2. Generate final session delegate EOA; record custody attestation",
      "3. Fund Hybrid SA with minimal USDC (≤ proposed period ceiling) + tiny ETH for later revoke UserOp — separate Gate 3 auth",
      "4. Re-run envelope with pinned fields; obtain separate written Gate 2B signature auth",
      "5. Owner eth_signTypedData_v4 only (no eth_sendTransaction / no 7702)",
      "6. Gate 4: public x402 settlement against lab seller under the signed parent — separate auth",
    ],
  };
}

/**
 * Refuse to build a signable SDK delegation while critical fields unresolved.
 */
export function assertGate2bNotSignable(
  pkg: Gate2bAuthorizationPackage = buildGate2bAuthorizationPackage(),
): void {
  if (pkg.signable || pkg.authorized) {
    throw new Error("Gate 2B package must remain non-signable / unauthorized");
  }
  const blockers = pkg.unresolvedFields.filter((f) => f.blocksSigning);
  if (blockers.length === 0) {
    throw new Error("Expected signing blockers until payTo/delegate/timing pinned");
  }
}

/**
 * Illustrative encoding shape AFTER payTo is pinned (offline demo only).
 * Uses a clearly labeled DRAFT payTo — not for PO signing.
 */
export function buildGate2bIllustrativeEncodingWithDraftPayTo(draftPayTo: Address): {
  readonly illustrativeOnly: true;
  readonly notForSigning: true;
  readonly draftPayTo: Address;
  readonly caveats: readonly { role: string; enforcer: Address; terms: Hex }[];
  readonly delegationHash: Hex;
} {
  const env = getSmartAccountsEnvironment(GATE2_CHAIN_ID);
  const now = Math.floor(Date.now() / 1000);
  const payTo = getAddress(draftPayTo);
  const unsigned = createDelegation({
    environment: env,
    from: GATE2_HYBRID_SA,
    to: GATE2B_PROPOSED_DELEGATE,
    salt: "0xd4d0",
    scope: {
      type: CaveatType.Erc20PeriodTransfer,
      tokenAddress: GATE2_USDC,
      periodAmount: GATE2B_PROPOSED_PERIOD_AMOUNT_ATOMIC,
      periodDuration: GATE2B_PROPOSED_PERIOD_DURATION_SECONDS,
      startDate: now,
    },
    caveats: [
      {
        type: CaveatType.Timestamp,
        afterThreshold: now,
        beforeThreshold: now + GATE2B_PROPOSED_TTL_SECONDS,
      },
      {
        type: CaveatType.Redeemer,
        redeemers: [...GATE2B_PROPOSED_REDEEMERS],
      },
      {
        type: CaveatType.AllowedTargets,
        targets: [GATE2_USDC],
      },
      {
        type: CaveatType.AllowedMethods,
        selectors: ["0xa9059cbb"],
      },
      {
        type: CaveatType.AllowedCalldata,
        startIndex: 16,
        value: pad(payTo),
      },
    ],
  });
  void toDelegationStruct;
  void SIGNABLE_DELEGATION_TYPED_DATA;
  return {
    illustrativeOnly: true,
    notForSigning: true,
    draftPayTo: payTo,
    caveats: unsigned.caveats.map((c) => ({
      role: c.enforcer,
      enforcer: getAddress(c.enforcer) as Address,
      terms: c.terms as Hex,
    })),
    delegationHash: hashDelegation(unsigned) as Hex,
  };
}
