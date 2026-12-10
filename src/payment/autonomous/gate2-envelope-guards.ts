/**
 * D15.3-D4A — Reusable fail-closed authorization-envelope safeguards.
 * Checks that can run BEFORE any signature request. Wallet-controlled
 * behavior the app cannot guarantee is listed explicitly as limitations.
 */

import { getAddress, type Address, type Hex } from "viem";
import {
  GATE2_CHAIN_ID,
  GATE2_DELEGATION_MANAGER,
  GATE2_EIP7702_PREFIX,
  GATE2_HYBRID_SA,
  GATE2_OWNER_EOA,
  GATE2_USDC,
} from "./gate2-identities.ts";
import type { Gate2PermissionPreview } from "./gate2-permission-preview.ts";

export const GATE2_ENVELOPE_GUARDS_VERSION =
  "d153d4a-gate2-envelope-guards@1" as const;

export type Gate2EnvelopeRejectionCode =
  | "WRONG_CHAIN"
  | "WRONG_OWNER"
  | "WRONG_HYBRID_DELEGATOR"
  | "OWNER_EQUALS_DELEGATOR"
  | "WRONG_SIGNATURE_METHOD"
  | "WRONG_TYPED_DATA_DOMAIN"
  | "CAVEAT_MISMATCH"
  | "UNEXPECTED_EIP7702"
  | "OWNER_CODE_NONEMPTY"
  | "UNEXPECTED_DM_REDEMPTION"
  | "EIP3009_OR_PERMIT2_FALLBACK"
  | "WRONG_RECIPIENT"
  | "WRONG_TOKEN"
  | "WRONG_DELEGATE"
  | "WRONG_REDEEMER"
  | "WRONG_PERIOD"
  | "WRONG_AMOUNT"
  | "WRONG_EXPIRY"
  | "ADDITIONAL_WALLET_REQUEST"
  | "UNEXPECTED_PUBLIC_TX"
  | "DISPLAY_ENCODED_MISMATCH"
  | "MISSING_CAVEAT"
  | "EXCESS_PER_PAYMENT"
  | "EXCESS_PERIOD_AGGREGATE"
  | "INVALID_PERIOD_RESET"
  | "REPLAY_INPUT_DRIFT"
  | "SIGNING_PATH_BLOCKED";

export type Gate2EnvelopeCheckResult =
  | { readonly ok: true; readonly code: "PASS"; readonly detail: string }
  | {
      readonly ok: false;
      readonly code: Gate2EnvelopeRejectionCode;
      readonly reason: string;
    };

export type Gate2ProposedWalletRequest = {
  readonly method: string;
  readonly chainId?: number;
  readonly from?: Address;
  readonly to?: Address;
  readonly data?: Hex;
  readonly authorizationList?: readonly unknown[];
  readonly typedData?: {
    readonly domain?: {
      readonly chainId?: number;
      readonly name?: string;
      readonly version?: string;
      readonly verifyingContract?: Address;
    };
    readonly primaryType?: string;
    readonly message?: {
      readonly delegator?: Address;
      readonly delegate?: Address;
      readonly salt?: string | bigint;
      readonly caveats?: readonly {
        readonly enforcer: Address;
        readonly terms: Hex;
      }[];
    };
  };
  readonly additionalRequests?: readonly { readonly method: string }[];
};

export type Gate2ChainSnapshot = {
  readonly ownerCode: Hex | "0x";
  readonly hybridCode: Hex | "0x";
  readonly observedChainId?: number;
};

export type Gate2EnvelopeContext = {
  readonly approvedPreview: Gate2PermissionPreview;
  readonly proposed: Gate2ProposedWalletRequest;
  readonly chainSnapshot?: Gate2ChainSnapshot;
  /** Absolute max ceilings for fixture/policy (fail if proposed exceeds). */
  readonly maxAllowedPeriodAtomic?: bigint;
  readonly maxAllowedPerPaymentAtomic?: bigint;
};

const ALLOWED_SIGN_METHOD = "eth_signTypedData_v4";
const BLOCKED_METHODS = new Set([
  "eth_sendTransaction",
  "eth_sendRawTransaction",
  "wallet_sendCalls",
  "wallet_sendTransaction",
  "personal_sign",
  "eth_sign",
  "eth_signTransaction",
]);

function fail(
  code: Gate2EnvelopeRejectionCode,
  reason: string,
): Gate2EnvelopeCheckResult {
  return { ok: false, code, reason };
}

function pass(detail: string): Gate2EnvelopeCheckResult {
  return { ok: true, code: "PASS", detail };
}

function sameAddr(a: string, b: string): boolean {
  return getAddress(a).toLowerCase() === getAddress(b).toLowerCase();
}

/**
 * Run all pre-signature envelope checks. First failure wins (fail-closed).
 */
export function validateGate2AuthorizationEnvelope(
  ctx: Gate2EnvelopeContext,
): Gate2EnvelopeCheckResult {
  const { approvedPreview: preview, proposed, chainSnapshot } = ctx;

  // 1 — expected chain ID
  const proposedChain =
    proposed.chainId ??
    proposed.typedData?.domain?.chainId ??
    chainSnapshot?.observedChainId;
  if (proposedChain !== GATE2_CHAIN_ID) {
    return fail(
      "WRONG_CHAIN",
      `Rejected: expected Base Sepolia chainId ${GATE2_CHAIN_ID}, got ${String(proposedChain)}`,
    );
  }
  if (preview.chain.chainId !== GATE2_CHAIN_ID) {
    return fail(
      "WRONG_CHAIN",
      `Rejected: approved preview chainId ${preview.chain.chainId} is not ${GATE2_CHAIN_ID}`,
    );
  }

  // 2 — expected owner
  if (!sameAddr(preview.controllerEoa, GATE2_OWNER_EOA)) {
    return fail(
      "WRONG_OWNER",
      `Rejected: preview controller ${preview.controllerEoa} is not the fixed owner EOA`,
    );
  }
  if (proposed.from && !sameAddr(proposed.from, GATE2_OWNER_EOA)) {
    return fail(
      "WRONG_OWNER",
      `Rejected: wallet from ${proposed.from} is not owner EOA ${GATE2_OWNER_EOA}`,
    );
  }

  // 3 — expected Hybrid delegator
  if (!sameAddr(preview.delegatorHybrid, GATE2_HYBRID_SA)) {
    return fail(
      "WRONG_HYBRID_DELEGATOR",
      `Rejected: preview delegator ${preview.delegatorHybrid} is not Hybrid SA ${GATE2_HYBRID_SA}`,
    );
  }
  const msgDelegator = proposed.typedData?.message?.delegator;
  if (msgDelegator && !sameAddr(msgDelegator, GATE2_HYBRID_SA)) {
    return fail(
      "WRONG_HYBRID_DELEGATOR",
      `Rejected: typed-data delegator ${msgDelegator} must be Hybrid SA ${GATE2_HYBRID_SA} (owner EOA must not be the delegator)`,
    );
  }
  if (sameAddr(preview.controllerEoa, preview.delegatorHybrid)) {
    return fail(
      "OWNER_EQUALS_DELEGATOR",
      "Rejected: owner EOA must not equal Hybrid delegator (D3B substitution class)",
    );
  }

  // 4 — signature method + typed-data domain
  if (proposed.method !== ALLOWED_SIGN_METHOD) {
    if (BLOCKED_METHODS.has(proposed.method)) {
      return fail(
        "SIGNING_PATH_BLOCKED",
        `Rejected: method ${proposed.method} is blocked for Gate 2. Only ${ALLOWED_SIGN_METHOD} with Hybrid-as-delegator typed data is allowed. Do not substitute eth_sendTransaction / EIP-7702 paths.`,
      );
    }
    return fail(
      "WRONG_SIGNATURE_METHOD",
      `Rejected: expected ${ALLOWED_SIGN_METHOD}, got ${proposed.method}`,
    );
  }
  const domain = proposed.typedData?.domain;
  if (
    !domain ||
    domain.name !== "DelegationManager" ||
    domain.version !== "1" ||
    domain.chainId !== GATE2_CHAIN_ID ||
    !domain.verifyingContract ||
    !sameAddr(domain.verifyingContract, GATE2_DELEGATION_MANAGER)
  ) {
    return fail(
      "WRONG_TYPED_DATA_DOMAIN",
      `Rejected: typed-data domain must be DelegationManager v1 / chain ${GATE2_CHAIN_ID} / verifyingContract ${GATE2_DELEGATION_MANAGER}`,
    );
  }
  if (proposed.typedData?.primaryType !== "Delegation") {
    return fail(
      "WRONG_TYPED_DATA_DOMAIN",
      `Rejected: primaryType must be Delegation, got ${String(proposed.typedData?.primaryType)}`,
    );
  }

  // 5 — exact decoded permission/caveat match against approved preview
  const proposedCaveats = proposed.typedData?.message?.caveats;
  if (!proposedCaveats || proposedCaveats.length === 0) {
    return fail("MISSING_CAVEAT", "Rejected: typed-data message has no caveats");
  }
  if (proposedCaveats.length !== preview.caveats.length) {
    return fail(
      "CAVEAT_MISMATCH",
      `Rejected: caveat count ${proposedCaveats.length} ≠ approved preview ${preview.caveats.length}`,
    );
  }
  for (let i = 0; i < preview.caveats.length; i++) {
    const a = preview.caveats[i]!;
    const b = proposedCaveats[i]!;
    if (
      !sameAddr(a.enforcer, b.enforcer) ||
      a.terms.toLowerCase() !== b.terms.toLowerCase()
    ) {
      return fail(
        "CAVEAT_MISMATCH",
        `Rejected: caveat[${i}] enforcer/terms do not match the approved preview (${a.role})`,
      );
    }
  }
  const hasPeriod = preview.caveats.some(
    (c) => c.role === "erc20-period-aggregate",
  );
  if (!hasPeriod) {
    return fail(
      "MISSING_CAVEAT",
      "Rejected: approved preview missing ERC20PeriodTransferEnforcer (period aggregate)",
    );
  }

  // 6 — reject any new EIP-7702 authorization
  if (
    proposed.authorizationList &&
    proposed.authorizationList.length > 0
  ) {
    return fail(
      "UNEXPECTED_EIP7702",
      "Rejected: EIP-7702 authorizationList is not authorized for Gate 2",
    );
  }

  // 7 — reject owner EOA code unexpectedly nonempty / 7702 prefix
  if (chainSnapshot) {
    const code = chainSnapshot.ownerCode.toLowerCase();
    if (code !== "0x" && code !== "") {
      if (code.startsWith(GATE2_EIP7702_PREFIX)) {
        return fail(
          "UNEXPECTED_EIP7702",
          "Rejected: owner EOA still has EIP-7702 code (0xef0100…). Clear smart-account / 7702 delegation before Gate 2 signing.",
        );
      }
      return fail(
        "OWNER_CODE_NONEMPTY",
        `Rejected: owner EOA code is nonempty (${chainSnapshot.ownerCode.slice(0, 20)}…). Gate 2 requires eth_getCode(owner)==0x`,
      );
    }
    if (
      chainSnapshot.hybridCode === "0x" ||
      (chainSnapshot.hybridCode as string) === ""
    ) {
      return fail(
        "WRONG_HYBRID_DELEGATOR",
        "Rejected: Hybrid SA has empty bytecode — cannot be the ERC-7710 delegator",
      );
    }
  }

  // 8 — reject unexpected DelegationManager redemption
  if (
    proposed.to &&
    sameAddr(proposed.to, GATE2_DELEGATION_MANAGER) &&
    proposed.method !== ALLOWED_SIGN_METHOD
  ) {
    return fail(
      "UNEXPECTED_DM_REDEMPTION",
      "Rejected: unexpected DelegationManager transaction (redeem/disable) during Gate 2A preview/sign prep",
    );
  }
  if (
    proposed.data &&
    /^0x3f3fe3bb/i.test(proposed.data) // redeemDelegations selector (illustrative guard)
  ) {
    return fail(
      "UNEXPECTED_DM_REDEMPTION",
      "Rejected: redeemDelegations calldata is not part of Gate 2 authorization envelope",
    );
  }

  // 9 — reject EIP-3009 / Permit2 fallback
  if (
    proposed.data &&
    (/^0x2fff816[0-9a-f]/i.test(proposed.data) || // receiveWithAuthorization family (broad)
      /permit2/i.test(proposed.method))
  ) {
    return fail(
      "EIP3009_OR_PERMIT2_FALLBACK",
      "Rejected: EIP-3009 / Permit2 fallback paths are hard-disabled for Gate 2 scope",
    );
  }

  // 10 — mismatched recipient, token, delegate, redeemer, period, amount, expiry
  const msgDelegate = proposed.typedData?.message?.delegate;
  if (msgDelegate && !sameAddr(msgDelegate, preview.delegate)) {
    return fail(
      "WRONG_DELEGATE",
      `Rejected: typed-data delegate ${msgDelegate} ≠ approved ${preview.delegate}`,
    );
  }
  if (!sameAddr(preview.paymentToken.address, GATE2_USDC)) {
    return fail(
      "WRONG_TOKEN",
      `Rejected: preview token ${preview.paymentToken.address} is not Base Sepolia USDC`,
    );
  }
  const tokenTerms = preview.caveats.find(
    (c) => c.role === "erc20-period-aggregate",
  )?.terms;
  if (
    tokenTerms &&
    !tokenTerms.toLowerCase().includes(GATE2_USDC.slice(2).toLowerCase())
  ) {
    return fail(
      "WRONG_TOKEN",
      "Rejected: period-transfer terms do not embed the expected USDC address",
    );
  }
  const recipientCaveat = preview.caveats.find(
    (c) => c.role === "allowed-calldata-recipient",
  );
  if (
    recipientCaveat &&
    !recipientCaveat.terms
      .toLowerCase()
      .includes(preview.payTo.slice(2).toLowerCase())
  ) {
    return fail(
      "WRONG_RECIPIENT",
      `Rejected: encoded payTo does not match approved recipient ${preview.payTo}`,
    );
  }
  const redeemerCaveat = preview.caveats.find(
    (c) => c.role === "redeemer-restriction",
  );
  if (
    redeemerCaveat &&
    !redeemerCaveat.terms
      .toLowerCase()
      .includes(preview.redeemer.slice(2).toLowerCase())
  ) {
    return fail(
      "WRONG_REDEEMER",
      `Rejected: encoded redeemer does not match approved ${preview.redeemer}`,
    );
  }
  if (preview.period.durationSeconds <= 0) {
    return fail(
      "WRONG_PERIOD",
      "Rejected: period duration must be positive",
    );
  }
  if (
    !preview.period.resetSemantics.includes("ERC20PeriodTransferEnforcer")
  ) {
    return fail(
      "INVALID_PERIOD_RESET",
      "Rejected: period reset semantics must be ERC20PeriodTransferEnforcer windows",
    );
  }
  if (preview.period.expiryUnix <= preview.period.startUnix) {
    return fail(
      "WRONG_EXPIRY",
      "Rejected: expiry must be strictly after start",
    );
  }
  if (preview.amounts.aggregatePerPeriodAtomic <= 0n) {
    return fail("WRONG_AMOUNT", "Rejected: period aggregate must be > 0");
  }
  if (
    ctx.maxAllowedPeriodAtomic !== undefined &&
    preview.amounts.aggregatePerPeriodAtomic > ctx.maxAllowedPeriodAtomic
  ) {
    return fail(
      "EXCESS_PERIOD_AGGREGATE",
      `Rejected: period aggregate ${preview.amounts.aggregatePerPeriodAtomic} exceeds max allowed ${ctx.maxAllowedPeriodAtomic}`,
    );
  }
  if (
    preview.amounts.maxPerPaymentAtomic !== null &&
    ctx.maxAllowedPerPaymentAtomic !== undefined &&
    preview.amounts.maxPerPaymentAtomic > ctx.maxAllowedPerPaymentAtomic
  ) {
    return fail(
      "EXCESS_PER_PAYMENT",
      `Rejected: per-payment preference ${preview.amounts.maxPerPaymentAtomic} exceeds max allowed ${ctx.maxAllowedPerPaymentAtomic}`,
    );
  }
  if (
    preview.amounts.maxPerPaymentAtomic !== null &&
    preview.amounts.maxPerPaymentAtomic >
      preview.amounts.aggregatePerPeriodAtomic
  ) {
    return fail(
      "EXCESS_PER_PAYMENT",
      "Rejected: per-payment preference exceeds period aggregate ceiling",
    );
  }

  // Display vs encoded: human USDC must match atomic
  const encodedAgg = preview.amounts.aggregatePerPeriodAtomic;
  const humanAgg = preview.amounts.aggregatePerPeriodUsdc;
  // crude consistency: human string must contain integer part of atomic/1e6
  const whole = (encodedAgg / 1_000_000n).toString();
  if (!humanAgg.startsWith(whole)) {
    return fail(
      "DISPLAY_ENCODED_MISMATCH",
      `Rejected: displayed aggregate ${humanAgg} USDC does not match encoded atomic ${encodedAgg.toString()}`,
    );
  }

  // Replay-sensitive salt
  const msgSalt = proposed.typedData?.message?.salt;
  if (msgSalt !== undefined) {
    const previewSalt = BigInt(preview.replay.salt);
    const proposedSalt =
      typeof msgSalt === "bigint" ? msgSalt : BigInt(msgSalt);
    if (previewSalt !== proposedSalt) {
      return fail(
        "REPLAY_INPUT_DRIFT",
        "Rejected: typed-data salt does not match approved preview (replay-sensitive)",
      );
    }
  }

  // 11 — reject additional wallet requests
  if (proposed.additionalRequests && proposed.additionalRequests.length > 0) {
    const extra = proposed.additionalRequests
      .map((r) => r.method)
      .filter((m) => m !== ALLOWED_SIGN_METHOD);
    if (extra.length > 0) {
      return fail(
        "ADDITIONAL_WALLET_REQUEST",
        `Rejected: additional wallet requests not allowed during Gate 2 sign prep: ${extra.join(", ")}`,
      );
    }
  }

  // 12 — reject unexpected public tx submissions
  const proposedMethod = proposed.method as string;
  if (
    proposedMethod === "eth_sendTransaction" ||
    proposedMethod === "eth_sendRawTransaction" ||
    proposedMethod === "wallet_sendCalls"
  ) {
    return fail(
      "UNEXPECTED_PUBLIC_TX",
      `Rejected: public transaction method ${proposedMethod} is closed for Gate 2A`,
    );
  }

  return pass(
    "All pre-signature Gate 2 envelope checks passed against the approved Hybrid-as-delegator preview",
  );
}

/**
 * What the app can guarantee before signing vs wallet-controlled behavior.
 */
export const GATE2_PRESIGNATURE_GUARANTEES = {
  appCanCheckBeforeSigning: [
    "Exact typed-data domain, primaryType, and message (delegator/delegate/caveats/salt)",
    "Owner EOA vs Hybrid SA identity separation on the approved preview",
    "eth_getCode(owner) emptiness / EIP-7702 prefix (read-only RPC)",
    "Hybrid bytecode presence (read-only RPC)",
    "Rejection of eth_sendTransaction / redeemDelegations / EIP-3009-Permit2 fallbacks in app request builders",
    "Rejection of authorizationList in any app-constructed request",
    "Display vs encoded amount consistency on the AgentHire preview surface",
  ],
  walletControlledCannotGuarantee: [
    "MetaMask may rewrite eth_sendTransaction into a smart-account / EIP-7702 path (D3B) — that method is therefore BLOCKED, not used",
    "MetaMask smart-account toggle cannot be read programmatically (G6) — Gate 2 requires manual confirmation or path remains blocked for sendTransaction",
    "Wallet UI may summarize typed data; AgentHire must show the full human preview before requesting eth_signTypedData_v4",
    "Post-broadcast detectors cannot prevent an irreversible signed op — hence fail-closed pre-sign checks",
  ],
  blockedExecutionPaths: [
    {
      path: "eth_sendTransaction / wallet_sendCalls for Gate 2 permission",
      status: "BLOCKED",
      reason:
        "Cannot reliably pre-inspect MetaMask smart-account / EIP-7702 substitution (D3B lesson)",
    },
    {
      path: "Owner-EOA-as-delegator EIP-7702 redelegation",
      status: "BLOCKED",
      reason: "Violates Hybrid-as-delegator architecture; no 7702 authorized",
    },
    {
      path: "Automatic EIP-3009 / Permit2 fallback",
      status: "BLOCKED",
      reason: "Hard-disabled for Gate 2 scope",
    },
  ],
} as const;

/**
 * Build a proposed wallet request that mirrors an approved preview
 * (for tests / offline simulation only — does not send).
 */
export function proposedRequestFromPreview(
  preview: Gate2PermissionPreview,
  overrides: Partial<Gate2ProposedWalletRequest> = {},
): Gate2ProposedWalletRequest {
  return {
    method: preview.signing.method,
    chainId: preview.chain.chainId,
    from: preview.controllerEoa,
    typedData: {
      domain: preview.signing.typedData.domain,
      primaryType: preview.signing.typedData.primaryType,
      message: {
        delegator: preview.delegatorHybrid,
        delegate: preview.delegate,
        salt: BigInt(preview.replay.salt),
        caveats: preview.caveats.map((c) => ({
          enforcer: c.enforcer,
          terms: c.terms,
        })),
      },
    },
    additionalRequests: [],
    ...overrides,
  };
}
