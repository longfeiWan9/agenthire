/**
 * D15.3-D4D-B — Gate 2B authorization package (Prepared — unsigned).
 * NOT AUTHORIZED. NON-SIGNABLE until PO-attested payTo + session delegate
 * (and start/expiry/salt) are pinned. No MetaMask request here.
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
import { computeTheoreticalLifetimeExposureAtomic } from "./gate2b-lifetime-exposure.ts";
import {
  describeLabSellerPayToSetupProcedure,
  describeSessionDelegateSetupProcedure,
  readPinnedLabSellerPayTo,
  readPinnedSessionDelegateAddress,
} from "./gate2b-po-setup-procedures.ts";
import { BASE_SEPOLIA_LAB_SELLER_REDEEMERS } from "./base-sepolia-lab-seller-adaptation.ts";

export const GATE2B_AUTH_PACKAGE_VERSION =
  "d153d4d-b-gate2b-authorization-package@2" as const;

/** MetaMask Base Sepolia prod facilitator EOAs (from /supported + SDK). */
export const GATE2B_PROPOSED_REDEEMERS = BASE_SEPOLIA_LAB_SELLER_REDEEMERS;

/**
 * Historical D4D-A placeholder — MUST NOT be treated as a real delegate.
 * Kept only so regressions can assert it is rejected as ready.
 */
export const GATE2B_REJECTED_PLACEHOLDER_DELEGATE =
  "0x111111111111111111111111111111111111d4d1" as Address;

/** Minimal practical Base Sepolia test amounts (proposals, not approved). */
export const GATE2B_PROPOSED_PERIOD_AMOUNT_ATOMIC = 10_000n; // 0.01 USDC
export const GATE2B_PROPOSED_PER_PAYMENT_PREFERENCE_ATOMIC = 5_000n; // 0.005 USDC
export const GATE2B_PROPOSED_PERIOD_DURATION_SECONDS = 86_400;
export const GATE2B_PROPOSED_TTL_SECONDS = 7 * 86_400;

export type Gate2bUnresolvedField = {
  readonly field: string;
  readonly status: "UNRESOLVED" | "PINNED" | "PROPOSED";
  readonly reason: string;
  readonly blocksSigning: boolean;
};

export type Gate2bAuthorizationPackage = {
  readonly version: typeof GATE2B_AUTH_PACKAGE_VERSION;
  readonly authorized: false;
  readonly label: "NOT AUTHORIZED";
  readonly productLabel: "Prepared — unsigned — no public spending authority";
  readonly signable: boolean;
  readonly signableInPrinciple: boolean;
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
    readonly proposedDelegate: Address | null;
    readonly proposedDelegateStatus: "UNRESOLVED" | "PINNED";
    readonly proposedRedeemers: typeof GATE2B_PROPOSED_REDEEMERS;
    readonly payTo: Address | null;
    readonly payToStatus: "UNRESOLVED" | "PINNED";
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
    readonly periodWindowsInTtl: number;
    readonly theoreticalLifetimeExposureAtomic: bigint;
    readonly theoreticalLifetimeExposureUsdc: string;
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
  readonly poSetup: {
    readonly sessionDelegate: ReturnType<
      typeof describeSessionDelegateSetupProcedure
    >;
    readonly labSellerPayTo: ReturnType<
      typeof describeLabSellerPayToSetupProcedure
    >;
  };
  readonly draftEncodingNote: string;
  readonly architecture: typeof GATE2_ARCHITECTURE;
  readonly frameworkVersion: typeof GATE2_FRAMEWORK_VERSION;
  readonly humanReviewLines: readonly string[];
  readonly nextStepsGate3: readonly string[];
};

/**
 * Build the Gate 2B PO decision package.
 * Reads outside-repo public attestations when present; never secrets.
 */
export function buildGate2bAuthorizationPackage(): Gate2bAuthorizationPackage {
  const pinnedDelegate = readPinnedSessionDelegateAddress();
  const pinnedPayTo = readPinnedLabSellerPayTo();

  const unresolved: Gate2bUnresolvedField[] = [
    {
      field: "payTo",
      status: pinnedPayTo ? "PINNED" : "UNRESOLVED",
      reason: pinnedPayTo
        ? `PO attestation present: ${pinnedPayTo}`
        : "Seller receive address depends on AgentHire-controlled Base Sepolia lab seller. Do not invent. Run po-record-lab-seller-payto.mjs after PO confirms address.",
      blocksSigning: !pinnedPayTo,
    },
    {
      field: "delegate",
      status: pinnedDelegate ? "PINNED" : "UNRESOLVED",
      reason: pinnedDelegate
        ? `PO attestation present: ${pinnedDelegate}`
        : "Session delegate requires PO-operated keygen (po-generate-session-delegate.mjs). Placeholder 0x1111…d4d1 is REJECTED. Address remains UNRESOLVED until attestation exists.",
      blocksSigning: !pinnedDelegate,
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
      reason:
        "Fresh SDK generateSalt() at signing prep — never reuse D3B/D4A fixture salts",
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
  const exposure = computeTheoreticalLifetimeExposureAtomic({
    periodAmountAtomic: GATE2B_PROPOSED_PERIOD_AMOUNT_ATOMIC,
    ttlSeconds: GATE2B_PROPOSED_TTL_SECONDS,
    periodDurationSeconds: GATE2B_PROPOSED_PERIOD_DURATION_SECONDS,
  });
  const lifetimeUsdc = formatUsdcAtomic(exposure.theoreticalMaxAtomic);

  const identitiesPinned = Boolean(pinnedDelegate && pinnedPayTo);
  // Timing/salt always bind at auth → never fully signable from this offline builder.
  const signableInPrinciple = identitiesPinned;
  const signable = false;

  return {
    version: GATE2B_AUTH_PACKAGE_VERSION,
    authorized: false,
    label: "NOT AUTHORIZED",
    productLabel: "Prepared — unsigned — no public spending authority",
    signable,
    signableInPrinciple,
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
      proposedDelegate: pinnedDelegate,
      proposedDelegateStatus: pinnedDelegate ? "PINNED" : "UNRESOLVED",
      proposedRedeemers: GATE2B_PROPOSED_REDEEMERS,
      payTo: pinnedPayTo,
      payToStatus: pinnedPayTo ? "PINNED" : "UNRESOLVED",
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
      periodWindowsInTtl: exposure.periodWindows,
      theoreticalLifetimeExposureAtomic: exposure.theoreticalMaxAtomic,
      theoreticalLifetimeExposureUsdc: lifetimeUsdc,
      worstCaseNote: exposure.note,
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
    poSetup: {
      sessionDelegate: describeSessionDelegateSetupProcedure(),
      labSellerPayTo: describeLabSellerPayToSetupProcedure(),
    },
    draftEncodingNote: identitiesPinned
      ? "Identities pinned via PO attestations. Full SDK encoding still requires start/expiry/salt at authorization prep. Package remains NON-SIGNABLE / NOT AUTHORIZED until written Gate 2B approval."
      : "Full SDK createDelegation encoding is produced only after payTo + final delegate + start/expiry/salt are pinned. Until then the package is NON-SIGNABLE and envelope guards must reject any wallet request.",
    architecture: GATE2_ARCHITECTURE,
    frameworkVersion: GATE2_FRAMEWORK_VERSION,
    humanReviewLines: [
      "Prepared — unsigned — no public spending authority",
      `Network: ${GATE2_NETWORK_LABEL} (${GATE2_CHAIN_ID})`,
      `Whose funds: Hybrid smart account ${GATE2_HYBRID_SA} (you control via owner ${GATE2_OWNER_EOA})`,
      `Who may spend: ${
        pinnedDelegate
          ? `session delegate ${pinnedDelegate} (PO-attested)`
          : "session delegate UNRESOLVED — run PO keygen; placeholder rejected"
      }`,
      `Recipient (payTo): ${
        pinnedPayTo
          ? `${pinnedPayTo} (PO-attested lab seller)`
          : "UNRESOLVED — AgentHire lab seller address TBD"
      }`,
      `Token: Base Sepolia USDC ${GATE2_USDC}`,
      `Period ceiling (on-chain): ${periodUsdc} USDC every ${GATE2B_PROPOSED_PERIOD_DURATION_SECONDS}s`,
      `Per-payment preference: ${perPayUsdc} USDC — NOT parent on-chain enforced`,
      `Theoretical lifetime exposure if continuously funded: ${lifetimeUsdc} USDC over ${exposure.periodWindows} period windows (7d TTL) — NOT the same as the per-period ceiling`,
      `Redeemers: MetaMask Sepolia prod facilitator trio (reconfirm at sign-time)`,
      `Expiry: start + 7 days (bind at authorization)`,
      `How to stop: Hybrid UserOp disableDelegation (later)`,
      "Gate 2B remains NOT AUTHORIZED — do not request MetaMask signature",
    ],
    nextStepsGate3: [
      "1. PO: generate session delegate via po-generate-session-delegate.mjs (outside Cursor custody)",
      "2. PO: confirm lab seller payTo; record via po-record-lab-seller-payto.mjs",
      "3. Separate written approval of lab seller deploy package BEFORE public hosting",
      "4. Fund Hybrid SA with minimal USDC (≤ proposed period ceiling) — separate Gate 3 auth",
      "5. Re-run envelope with pinned fields + fresh salt/start/expiry; obtain separate written Gate 2B signature auth",
      "6. Owner eth_signTypedData_v4 only (no eth_sendTransaction / no 7702)",
      "7. Gate 4: public x402 settlement against lab seller under the signed parent — separate auth; exactly one paid attempt",
    ],
  };
}

/**
 * Refuse to build a signable SDK delegation while critical fields unresolved
 * or while authorized flag is somehow flipped.
 */
export function assertGate2bNotSignable(
  pkg: Gate2bAuthorizationPackage = buildGate2bAuthorizationPackage(),
): void {
  if (pkg.authorized) {
    throw new Error("Gate 2B package must remain unauthorized");
  }
  if (pkg.signable) {
    throw new Error("Gate 2B package must remain non-signable in this offline builder");
  }
  const blockers = pkg.unresolvedFields.filter((f) => f.blocksSigning);
  if (blockers.length === 0) {
    throw new Error(
      "Expected signing blockers (at least start/expiry/salt) until authorization prep",
    );
  }
}

/**
 * Illustrative encoding shape AFTER payTo + delegate are supplied (offline demo).
 * Uses clearly labeled DRAFT identities — not for PO signing.
 */
export function buildGate2bIllustrativeEncoding(input: {
  readonly draftPayTo: Address;
  readonly draftDelegate: Address;
}): {
  readonly illustrativeOnly: true;
  readonly notForSigning: true;
  readonly draftPayTo: Address;
  readonly draftDelegate: Address;
  readonly caveats: readonly { role: string; enforcer: Address; terms: Hex }[];
  readonly delegationHash: Hex;
  readonly humanTermsMatchEncoding: true;
} {
  if (
    getAddress(input.draftDelegate) ===
    getAddress(GATE2B_REJECTED_PLACEHOLDER_DELEGATE)
  ) {
    throw new Error("Refusing rejected placeholder as draft delegate");
  }
  const env = getSmartAccountsEnvironment(GATE2_CHAIN_ID);
  const now = Math.floor(Date.now() / 1000);
  const payTo = getAddress(input.draftPayTo);
  const delegate = getAddress(input.draftDelegate);
  const unsigned = createDelegation({
    environment: env,
    from: GATE2_HYBRID_SA,
    to: delegate,
    salt: "0xd4db",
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
    draftDelegate: delegate,
    caveats: unsigned.caveats.map((c) => ({
      role: c.enforcer,
      enforcer: getAddress(c.enforcer) as Address,
      terms: c.terms as Hex,
    })),
    delegationHash: hashDelegation(unsigned) as Hex,
    humanTermsMatchEncoding: true,
  };
}

/** @deprecated Use buildGate2bIllustrativeEncoding — kept for D4D-A test compat. */
export function buildGate2bIllustrativeEncodingWithDraftPayTo(
  draftPayTo: Address,
): ReturnType<typeof buildGate2bIllustrativeEncoding> {
  // Offline demo only: synthetic draft delegate distinct from rejected placeholder.
  const draftDelegate = getAddress(
    "0x222222222222222222222222222222222222d4dB",
  );
  return buildGate2bIllustrativeEncoding({ draftPayTo, draftDelegate });
}
