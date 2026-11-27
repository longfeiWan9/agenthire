/**
 * D9.2-A2 — Exact offer pinning for x402 buyer payload construction.
 *
 * Never allow SDK selectPaymentRequirements / policies to silently switch
 * scheme, network, asset, amount, payTo, or transfer method after approval.
 */

import { getAddress, isAddressEqual } from "viem";
import {
  APPROVED_USDC_BY_NETWORK,
  APPROVED_X402_SCHEME,
  APPROVED_X402_VERSION,
  isApprovedPaymentNetwork,
} from "../../x402/challenge-types.ts";
import type {
  BuyerClientErrorCode,
  BuyerSupportedNetwork,
  Eip3009TransferMode,
  PaymentRequiredEnvelope,
  PinnedPaymentOffer,
} from "./types.ts";
import { BUYER_SUPPORTED_NETWORKS } from "./types.ts";

export class OfferPinError extends Error {
  readonly code: BuyerClientErrorCode;
  constructor(code: BuyerClientErrorCode, message: string) {
    super(message);
    this.name = "OfferPinError";
    this.code = code;
  }
}

function asAddress(value: unknown, field: string): `0x${string}` {
  if (typeof value !== "string" || !value.startsWith("0x")) {
    throw new OfferPinError("UNSUPPORTED_ASSET", `invalid ${field}`);
  }
  try {
    return getAddress(value);
  } catch {
    throw new OfferPinError("UNSUPPORTED_ASSET", `invalid ${field}: ${value}`);
  }
}

function asAmount(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) {
    throw new OfferPinError("UNSUPPORTED_OFFER" as BuyerClientErrorCode, "invalid amount");
  }
  return value;
}

function resolveEip3009Mode(
  extra: Record<string, unknown>,
): Eip3009TransferMode {
  const method = extra.assetTransferMethod;
  if (method == null) {
    return { kind: "sdkDefaultAbsent", value: "eip3009" };
  }
  if (method === "eip3009") {
    return { kind: "explicit", value: "eip3009" };
  }
  throw new OfferPinError(
    "UNSUPPORTED_TRANSFER_METHOD",
    `assetTransferMethod "${String(method)}" not supported in D9.2-A2 (exact/EIP-3009 only)`,
  );
}

/**
 * Validate and normalize a single exact/EIP-3009 offer for AgentHire buyer scope.
 */
export function pinExactEip3009Offer(input: {
  readonly offer: Record<string, unknown>;
  readonly resourceUrl?: string | null;
}): PinnedPaymentOffer {
  const { offer } = input;
  if (offer.scheme !== APPROVED_X402_SCHEME) {
    throw new OfferPinError(
      "UNSUPPORTED_SCHEME",
      `scheme "${String(offer.scheme)}" ≠ exact`,
    );
  }
  const network = String(offer.network ?? "");
  if (
    !isApprovedPaymentNetwork(network) ||
    !(BUYER_SUPPORTED_NETWORKS as readonly string[]).includes(network)
  ) {
    throw new OfferPinError(
      "UNSUPPORTED_NETWORK",
      `network "${network}" not in buyer scope`,
    );
  }
  const typedNetwork = network as BuyerSupportedNetwork;
  // Preserve exact challenge wire strings for accepted echo (D9.3-C).
  const wireAsset = String(offer.asset);
  const wirePayTo = String(offer.payTo);
  const asset = asAddress(offer.asset, "asset");
  const approved = APPROVED_USDC_BY_NETWORK[typedNetwork];
  if (!isAddressEqual(asset, getAddress(approved))) {
    throw new OfferPinError(
      "UNSUPPORTED_ASSET",
      `asset ${asset} ≠ approved USDC ${approved} for ${typedNetwork}`,
    );
  }
  const payTo = asAddress(offer.payTo, "payTo");
  const amount = asAmount(offer.amount);
  const maxTimeoutSeconds = offer.maxTimeoutSeconds;
  if (
    typeof maxTimeoutSeconds !== "number" ||
    !Number.isFinite(maxTimeoutSeconds) ||
    maxTimeoutSeconds <= 0
  ) {
    throw new OfferPinError(
      "UNSUPPORTED_OFFER" as BuyerClientErrorCode,
      "invalid maxTimeoutSeconds",
    );
  }
  const extraRaw = offer.extra;
  if (extraRaw == null || typeof extraRaw !== "object" || Array.isArray(extraRaw)) {
    throw new OfferPinError(
      "UNSUPPORTED_OFFER" as BuyerClientErrorCode,
      "extra object required (token name/version for EIP-3009 domain)",
    );
  }
  const extra = { ...(extraRaw as Record<string, unknown>) };
  if (typeof extra.name !== "string" || typeof extra.version !== "string") {
    throw new OfferPinError(
      "UNSUPPORTED_OFFER" as BuyerClientErrorCode,
      "extra.name and extra.version required for EIP-3009",
    );
  }
  const eip3009TransferMode = resolveEip3009Mode(extra);

  return {
    scheme: "exact",
    network: typedNetwork,
    asset,
    amount,
    payTo,
    wireAsset,
    wirePayTo,
    maxTimeoutSeconds,
    extra,
    eip3009TransferMode,
    resourceUrl: input.resourceUrl ?? null,
  };
}

/** Deep-stable comparable identity for a pinned offer (excludes resourceUrl). */
export function offerIdentity(offer: PinnedPaymentOffer): Record<string, unknown> {
  return {
    scheme: offer.scheme,
    network: offer.network,
    asset: getAddress(offer.asset),
    amount: offer.amount,
    payTo: getAddress(offer.payTo),
    // Wire casing is part of server deepEqual matching — keep it in identity.
    wireAsset: offer.wireAsset,
    wirePayTo: offer.wirePayTo,
    maxTimeoutSeconds: offer.maxTimeoutSeconds,
    extra: offer.extra,
    eip3009TransferMode: offer.eip3009TransferMode,
  };
}

export function assertSamePinnedOffer(
  expected: PinnedPaymentOffer,
  actual: PinnedPaymentOffer,
  context: string,
): void {
  const a = offerIdentity(expected);
  const b = offerIdentity(actual);
  const keys = Object.keys(a) as (keyof typeof a)[];
  for (const key of keys) {
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) {
      throw new OfferPinError(
        "OFFER_PIN_MISMATCH",
        `${context}: pinned field "${String(key)}" mismatch`,
      );
    }
  }
}

export function assertAddressesEqual(
  expected: string,
  actual: string,
  field: string,
): void {
  try {
    if (!isAddressEqual(getAddress(expected), getAddress(actual))) {
      throw new OfferPinError(
        "OFFER_PIN_MISMATCH",
        `${field} mismatch: ${expected} ≠ ${actual}`,
      );
    }
  } catch (err) {
    if (err instanceof OfferPinError) throw err;
    throw new OfferPinError("OFFER_PIN_MISMATCH", `${field} invalid address`);
  }
}

/**
 * Locate the pinned offer inside PaymentRequired.accepts (identity match).
 * Fail closed if missing or ambiguous duplicates differ.
 */
export function findPinnedAcceptIndex(
  envelope: PaymentRequiredEnvelope,
  pinned: PinnedPaymentOffer,
): number {
  if (envelope.x402Version !== APPROVED_X402_VERSION) {
    throw new OfferPinError(
      "UNSUPPORTED_X402_VERSION",
      `x402Version ${envelope.x402Version} ≠ ${APPROVED_X402_VERSION}`,
    );
  }
  const matches: number[] = [];
  envelope.accepts.forEach((entry, index) => {
    try {
      const resourceUrl =
        typeof envelope.resource?.url === "string" ? envelope.resource.url : null;
      const candidate = pinExactEip3009Offer({ offer: entry, resourceUrl });
      assertSamePinnedOffer(pinned, candidate, `accepts[${index}]`);
      matches.push(index);
    } catch {
      // not a match
    }
  });
  if (matches.length === 0) {
    throw new OfferPinError(
      "OFFER_NOT_IN_ACCEPTS",
      "pinned offer not present in PaymentRequired.accepts",
    );
  }
  if (matches.length > 1) {
    // Identical duplicates are OK — return first. Differing duplicates already failed pin.
  }
  return matches[0]!;
}

/**
 * Convert pinned offer to SDK PaymentRequirements shape.
 * Echo wireAsset/wirePayTo exactly so server deepEqual matching succeeds.
 */
export function toSdkPaymentRequirements(
  pinned: PinnedPaymentOffer,
): {
  scheme: string;
  network: string;
  asset: string;
  amount: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: Record<string, unknown>;
} {
  return {
    scheme: pinned.scheme,
    network: pinned.network,
    asset: pinned.wireAsset,
    amount: pinned.amount,
    payTo: pinned.wirePayTo,
    maxTimeoutSeconds: pinned.maxTimeoutSeconds,
    extra: { ...pinned.extra },
  };
}

/**
 * Local replica of @x402/core paymentRequirementsMatchAccepted core check
 * (deepEqual on fields except extra subset). Used for offline diagnosis/tests.
 */
export function acceptedMatchesAdvertised(input: {
  readonly advertised: Record<string, unknown>;
  readonly accepted: Record<string, unknown>;
}): boolean {
  const { extra: _a, ...requiredCore } = input.advertised;
  const { extra: _b, ...acceptedCore } = input.accepted;
  return JSON.stringify(sortKeys(requiredCore)) === JSON.stringify(sortKeys(acceptedCore));
}

function sortKeys(obj: Record<string, unknown>): Record<string, unknown> {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const value = obj[key];
    sorted[key] =
      value !== null && typeof value === "object" && !Array.isArray(value)
        ? sortKeys(value as Record<string, unknown>)
        : value;
  }
  return sorted;
}

/**
 * Fail-closed selector: only returns the single pre-validated pinned offer.
 * Never selects an alternate accept entry.
 */
export function createPinnedPaymentRequirementsSelector(
  pinned: PinnedPaymentOffer,
): (x402Version: number, requirements: Array<Record<string, unknown>>) => Record<string, unknown> {
  return (x402Version, requirements) => {
    if (x402Version !== APPROVED_X402_VERSION) {
      throw new OfferPinError(
        "UNSUPPORTED_X402_VERSION",
        `selector refused x402Version ${x402Version}`,
      );
    }
    if (requirements.length !== 1) {
      throw new OfferPinError(
        "OFFER_PIN_MISMATCH",
        `selector expected exactly 1 requirement after pin filter, got ${requirements.length}`,
      );
    }
    const only = requirements[0]!;
    const candidate = pinExactEip3009Offer({
      offer: only,
      resourceUrl: pinned.resourceUrl,
    });
    assertSamePinnedOffer(pinned, candidate, "selectPaymentRequirements");
    return toSdkPaymentRequirements(pinned);
  };
}
