/**
 * D9.2-A — External Base Sepolia payment compatibility preflight (offline).
 *
 * Aggregates independent compatibility dimensions without authorizing payment,
 * signing, facilitator verify/settle, or paymentReady transitions.
 *
 * STRICTLY_OFFLINE when assessing fixtures. No private keys. No network I/O.
 */

import { createHash } from "node:crypto";
import { getAddress, isAddressEqual } from "viem";
import {
  APPROVED_ASSET_TRANSFER_METHODS,
  APPROVED_SEPOLIA_TEST_USDC,
  APPROVED_USDC_BY_NETWORK,
  APPROVED_X402_SCHEME,
  APPROVED_X402_VERSION,
  type ParsedPaymentRequirement,
} from "../x402/challenge-types.ts";
import { canonicalSerialize, fingerprintBinding } from "../hiring/approval-policy.ts";
import type { ApprovalBinding } from "../hiring/approval-policy.ts";

export const SEPOLIA_PREFLIGHT_VERSION = "1.0" as const;
export const SEPOLIA_EXECUTION_NETWORK = "eip155:84532" as const;

export type ServiceOperationClass =
  | "READ_ONLY_CONFIRMED"
  | "BOUNDED_SIDE_EFFECTS_DOCUMENTED"
  | "SIDE_EFFECTS_UNVERIFIED"
  | "UNSAFE_FOR_CURRENT_EXECUTION_POLICY";

export type FacilitatorIdentityClass =
  | "FACILITATOR_IDENTIFIED"
  | "FACILITATOR_UNVERIFIED";

export type FacilitatorCapabilityClass =
  | "PUBLIC_CAPABILITIES_COMPATIBLE"
  | "PUBLIC_CAPABILITIES_INCOMPATIBLE"
  | "FACILITATOR_UNVERIFIED"
  | "LIVE_VERIFICATION_DEFERRED";

export type PreflightRecommendation =
  | "READY_FOR_AUTHORIZATION_REVIEW"
  | "CONDITIONAL_PREFLIGHT"
  | "BLOCKED"
  | "UNAVAILABLE";

export type EvidenceClass =
  | "Previously observed evidence"
  | "Fresh read-only observation"
  | "Authoritative documentation"
  | "Installed implementation inspection"
  | "Deterministic offline test"
  | "Inference"
  | "Unverified";

export type UnsignedEip3009Schema = {
  readonly mechanism: "eip3009";
  readonly network: typeof SEPOLIA_EXECUTION_NETWORK;
  readonly verifyingContract: string;
  readonly tokenName: string;
  readonly tokenVersion: string;
  readonly chainId: 84532;
  readonly payTo: string;
  readonly amount: string;
  readonly maxTimeoutSeconds: number | null;
  readonly executable: false;
  readonly signed: false;
};

export type FacilitatorAssessmentInput = {
  readonly identity: FacilitatorIdentityClass;
  readonly facilitatorId: string | null;
  readonly source: string | null;
  readonly publicCapabilityEndpoint: string | null;
  readonly advertisedVersions: readonly number[];
  readonly supportsExact: boolean | null;
  readonly supportsSepolia: boolean | null;
  readonly supportsEip3009: boolean | null;
  readonly capabilityClass: FacilitatorCapabilityClass;
  readonly notes: readonly string[];
};

export type SepoliaOfferSnapshot = {
  readonly scheme: string;
  readonly network: string;
  readonly asset: string;
  readonly amount: string;
  readonly payTo: string;
  readonly assetTransferMethod: string | null;
  readonly maxTimeoutSeconds: number | null;
  readonly resource: string | null;
};

export type SepoliaPaymentPreflightInput = {
  readonly providerKey: string;
  readonly agentId: string;
  readonly registryAddress: string;
  readonly registrationNetwork: typeof SEPOLIA_EXECUTION_NETWORK;
  readonly endpointMethod: string;
  readonly endpointUrl: string;
  readonly offer: SepoliaOfferSnapshot;
  readonly tokenDecimalsVerified: boolean;
  readonly tokenDecimals: number | null;
  readonly tokenName: string | null;
  readonly tokenVersion: string | null;
  readonly serviceOperationClass: ServiceOperationClass;
  readonly facilitator: FacilitatorAssessmentInput;
  readonly installedExactEip3009Client: boolean;
  readonly payerAddressDesignated: boolean;
  readonly requestBodyDigest: string | null;
  readonly evidenceRefs: readonly string[];
};

export type SepoliaPaymentPreflightAssessment = {
  readonly version: typeof SEPOLIA_PREFLIGHT_VERSION;
  readonly providerKey: string;
  readonly structuralNetworkAssetOk: boolean;
  readonly signingMechanismClass:
    | "eip3009-explicit"
    | "eip3009-default-inferred"
    | "unsupported"
    | "ambiguous";
  readonly unsignedAuthorizationSchema: UnsignedEip3009Schema | null;
  readonly serviceOperationClass: ServiceOperationClass;
  readonly facilitator: FacilitatorAssessmentInput;
  readonly quoteBindingDigest: string;
  readonly paymentReady: false;
  readonly signingAuthorized: false;
  readonly recommendation: PreflightRecommendation;
  readonly blockers: readonly string[];
  readonly remainingChecks: readonly string[];
  readonly evidenceRefs: readonly string[];
};

function normalizeAddress(value: string): string | null {
  try {
    return getAddress(value);
  } catch {
    return null;
  }
}

export function classifySigningMechanism(
  offer: Pick<SepoliaOfferSnapshot, "scheme" | "assetTransferMethod">,
): SepoliaPaymentPreflightAssessment["signingMechanismClass"] {
  if (offer.scheme !== APPROVED_X402_SCHEME) {
    return "unsupported";
  }
  const method = offer.assetTransferMethod;
  if (method == null) {
    return "eip3009-default-inferred";
  }
  if (
    (APPROVED_ASSET_TRANSFER_METHODS as readonly string[]).includes(method)
  ) {
    if (method === "eip3009") return "eip3009-explicit";
    return "unsupported";
  }
  return "unsupported";
}

export function assessNetworkAssetCompatibility(offer: SepoliaOfferSnapshot): {
  readonly ok: boolean;
  readonly reasons: readonly string[];
} {
  const reasons: string[] = [];
  if (offer.network !== SEPOLIA_EXECUTION_NETWORK) {
    reasons.push(`network ${offer.network} ≠ ${SEPOLIA_EXECUTION_NETWORK}`);
  }
  if (offer.scheme !== APPROVED_X402_SCHEME) {
    reasons.push(`scheme ${offer.scheme} ≠ ${APPROVED_X402_SCHEME}`);
  }
  const asset = normalizeAddress(offer.asset);
  const approved = normalizeAddress(APPROVED_SEPOLIA_TEST_USDC);
  if (
    !asset ||
    !approved ||
    !isAddressEqual(asset as `0x${string}`, approved as `0x${string}`)
  ) {
    reasons.push(
      `asset ${offer.asset} ≠ approved Sepolia USDC ${APPROVED_SEPOLIA_TEST_USDC}`,
    );
  }
  if (offer.network === "eip155:8453") {
    reasons.push("Base Mainnet offer rejected for Sepolia execution scope");
  }
  if (offer.network === SEPOLIA_EXECUTION_NETWORK && asset && approved) {
    const mainnet = normalizeAddress(APPROVED_USDC_BY_NETWORK["eip155:8453"]);
    if (
      mainnet &&
      isAddressEqual(asset as `0x${string}`, mainnet as `0x${string}`)
    ) {
      reasons.push("Mainnet USDC address rejected on Sepolia offer");
    }
  }
  if (!/^[0-9]+$/.test(offer.amount)) {
    reasons.push("amount is not an unsigned integer string");
  }
  if (!normalizeAddress(offer.payTo)) {
    reasons.push("payTo is not a valid address");
  }
  return { ok: reasons.length === 0, reasons };
}

export function buildUnsignedEip3009Schema(args: {
  readonly offer: SepoliaOfferSnapshot;
  readonly tokenName: string;
  readonly tokenVersion: string;
}): UnsignedEip3009Schema | null {
  const signing = classifySigningMechanism(args.offer);
  if (
    signing !== "eip3009-explicit" &&
    signing !== "eip3009-default-inferred"
  ) {
    return null;
  }
  const asset = normalizeAddress(args.offer.asset);
  const payTo = normalizeAddress(args.offer.payTo);
  if (!asset || !payTo) return null;
  return {
    mechanism: "eip3009",
    network: SEPOLIA_EXECUTION_NETWORK,
    verifyingContract: asset,
    tokenName: args.tokenName,
    tokenVersion: args.tokenVersion,
    chainId: 84532,
    payTo,
    amount: args.offer.amount,
    maxTimeoutSeconds: args.offer.maxTimeoutSeconds,
    executable: false,
    signed: false,
  };
}

export function preflightQuoteBindingDigest(input: {
  readonly providerKey: string;
  readonly agentId: string;
  readonly registryAddress: string;
  readonly endpointMethod: string;
  readonly endpointUrl: string;
  readonly offer: SepoliaOfferSnapshot;
  readonly serviceOperationClass: ServiceOperationClass;
  readonly requestBodyDigest: string | null;
}): string {
  return createHash("sha256")
    .update(
      canonicalSerialize({
        scope: "d92a-sepolia-preflight",
        registrationNetwork: SEPOLIA_EXECUTION_NETWORK,
        registryAddress: input.registryAddress.toLowerCase(),
        agentId: input.agentId,
        providerKey: input.providerKey,
        endpointMethod: input.endpointMethod.toUpperCase(),
        endpointUrl: input.endpointUrl,
        requestBodyDigest: input.requestBodyDigest,
        x402Version: APPROVED_X402_VERSION,
        scheme: input.offer.scheme,
        network: input.offer.network,
        asset: normalizeAddress(input.offer.asset),
        amount: input.offer.amount,
        payTo: normalizeAddress(input.offer.payTo),
        assetTransferMethod: input.offer.assetTransferMethod,
        maxTimeoutSeconds: input.offer.maxTimeoutSeconds,
        serviceOperationClass: input.serviceOperationClass,
      }),
      "utf8",
    )
    .digest("hex");
}

export function assessFacilitatorPublicCapabilities(args: {
  readonly identity: FacilitatorIdentityClass;
  readonly kinds: readonly {
    readonly x402Version?: number;
    readonly scheme?: string;
    readonly network?: string;
    readonly extra?: { readonly assetTransferMethod?: string };
  }[];
}): FacilitatorCapabilityClass {
  if (args.identity !== "FACILITATOR_IDENTIFIED") {
    return "FACILITATOR_UNVERIFIED";
  }
  const match = args.kinds.some(
    (k) =>
      k.x402Version === APPROVED_X402_VERSION &&
      k.scheme === APPROVED_X402_SCHEME &&
      k.network === SEPOLIA_EXECUTION_NETWORK,
  );
  return match
    ? "PUBLIC_CAPABILITIES_COMPATIBLE"
    : "PUBLIC_CAPABILITIES_INCOMPATIBLE";
}

/**
 * Fail-closed mock signer for offline tests — any invoke throws.
 */
export function createRejectingSignerMock(): {
  readonly signTypedData: (...args: unknown[]) => never;
  readonly signMessage: (...args: unknown[]) => never;
  readonly signTransaction: (...args: unknown[]) => never;
} {
  const boom = () => {
    throw new Error("D9.2-A NO_SIGNING — signer mock invoked");
  };
  return {
    signTypedData: boom,
    signMessage: boom,
    signTransaction: boom,
  };
}

export function createRejectingFacilitatorMock(): {
  readonly verify: (...args: unknown[]) => never;
  readonly settle: (...args: unknown[]) => never;
} {
  const boom = () => {
    throw new Error("D9.2-A NO_LIVE_PAYMENT — facilitator mock invoked");
  };
  return { verify: boom, settle: boom };
}

export function requirementToOfferSnapshot(
  requirement: ParsedPaymentRequirement,
): SepoliaOfferSnapshot {
  return {
    scheme: requirement.scheme,
    network: requirement.network,
    asset: requirement.asset,
    amount: requirement.amount,
    payTo: requirement.payTo,
    assetTransferMethod: requirement.assetTransferMethod,
    maxTimeoutSeconds: requirement.maxTimeoutSeconds,
    resource: requirement.resource,
  };
}

export function assessSepoliaPaymentPreflight(
  input: SepoliaPaymentPreflightInput,
): SepoliaPaymentPreflightAssessment {
  const networkAsset = assessNetworkAssetCompatibility(input.offer);
  const signingMechanismClass = classifySigningMechanism(input.offer);
  const unsignedAuthorizationSchema =
    input.tokenName && input.tokenVersion
      ? buildUnsignedEip3009Schema({
          offer: input.offer,
          tokenName: input.tokenName,
          tokenVersion: input.tokenVersion,
        })
      : null;

  const blockers: string[] = [];
  const remainingChecks: string[] = [];

  if (!networkAsset.ok) {
    blockers.push(...networkAsset.reasons);
  }
  if (!input.tokenDecimalsVerified || input.tokenDecimals == null) {
    blockers.push("token decimals not verified via read-only RPC");
  }
  if (
    signingMechanismClass === "unsupported" ||
    signingMechanismClass === "ambiguous"
  ) {
    blockers.push(`signing mechanism ${signingMechanismClass}`);
  }
  if (
    input.serviceOperationClass === "UNSAFE_FOR_CURRENT_EXECUTION_POLICY"
  ) {
    blockers.push("service operation unsafe under current execution policy");
  }
  if (input.serviceOperationClass === "SIDE_EFFECTS_UNVERIFIED") {
    remainingChecks.push("service side effects insufficiently understood");
  }
  if (input.facilitator.identity !== "FACILITATOR_IDENTIFIED") {
    remainingChecks.push("actual facilitator identity not established");
  }
  if (
    input.facilitator.capabilityClass === "FACILITATOR_UNVERIFIED" ||
    input.facilitator.capabilityClass === "LIVE_VERIFICATION_DEFERRED"
  ) {
    remainingChecks.push(
      "facilitator public capability / live acceptance unverified",
    );
  }
  if (input.facilitator.capabilityClass === "PUBLIC_CAPABILITIES_INCOMPATIBLE") {
    blockers.push("identified facilitator public capabilities incompatible");
  }
  if (!input.installedExactEip3009Client) {
    remainingChecks.push(
      "no installed @x402/evm (or equivalent) live EIP-3009 payment client in lockfile",
    );
  }
  if (!input.payerAddressDesignated) {
    remainingChecks.push(
      "no designated public testnet payer address in non-secret config",
    );
  }
  remainingChecks.push(
    "human payment authorization required (structural preflight ≠ approval)",
  );
  remainingChecks.push(
    "live facilitator /verify and /settle deferred until authorized execution",
  );

  let recommendation: PreflightRecommendation;
  if (blockers.length > 0) {
    recommendation = "BLOCKED";
  } else if (
    input.facilitator.identity === "FACILITATOR_IDENTIFIED" &&
    input.facilitator.capabilityClass === "PUBLIC_CAPABILITIES_COMPATIBLE" &&
    input.installedExactEip3009Client &&
    (input.serviceOperationClass === "READ_ONLY_CONFIRMED" ||
      input.serviceOperationClass === "BOUNDED_SIDE_EFFECTS_DOCUMENTED") &&
    signingMechanismClass !== "unsupported"
  ) {
    recommendation = "READY_FOR_AUTHORIZATION_REVIEW";
  } else {
    recommendation = "CONDITIONAL_PREFLIGHT";
  }

  return {
    version: SEPOLIA_PREFLIGHT_VERSION,
    providerKey: input.providerKey,
    structuralNetworkAssetOk: networkAsset.ok,
    signingMechanismClass,
    unsignedAuthorizationSchema,
    serviceOperationClass: input.serviceOperationClass,
    facilitator: input.facilitator,
    quoteBindingDigest: preflightQuoteBindingDigest(input),
    paymentReady: false,
    signingAuthorized: false,
    recommendation,
    blockers,
    remainingChecks,
    evidenceRefs: input.evidenceRefs,
  };
}

/** Prove approval fingerprint changes across security-relevant mutations. */
export function approvalBindingWouldInvalidate(
  base: ApprovalBinding,
  mutate: (binding: ApprovalBinding) => ApprovalBinding,
): boolean {
  const a = fingerprintBinding(base);
  const b = fingerprintBinding(mutate(base));
  return a !== b;
}
