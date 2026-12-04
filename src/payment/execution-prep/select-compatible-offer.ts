/**
 * D13.4 Task B — Safe multi-offer PaymentRequired selection.
 *
 * Identify network/mechanism before EVM address validation.
 * Never hardcode accepts[0]. Reject GatewayWalletBatched / non-standard domains.
 * Preserve wire casing on the selected offer.
 */

import { getAddress, isAddressEqual } from "viem";
import {
  APPROVED_USDC_BY_NETWORK,
  APPROVED_X402_SCHEME,
  APPROVED_X402_VERSION,
} from "../../x402/challenge-types.ts";
import type {
  BuyerSupportedNetwork,
  PaymentRequiredEnvelope,
  PinnedPaymentOffer,
} from "../x402-buyer/types.ts";
import { BUYER_SUPPORTED_NETWORKS } from "../x402-buyer/types.ts";
import { pinExactEip3009Offer, OfferPinError } from "../x402-buyer/offer-pin.ts";
import type { ExperimentScope } from "./experiment-scope.ts";

export class CompatibleOfferSelectError extends Error {
  readonly code:
    | "NO_COMPATIBLE_OFFER"
    | "AMBIGUOUS_COMPATIBLE_OFFERS"
    | "MALFORMED_ENVELOPE"
    | "UNSUPPORTED_X402_VERSION"
    | "SELECTED_OFFER_REJECTED";
  constructor(code: CompatibleOfferSelectError["code"], message: string) {
    super(message);
    this.name = "CompatibleOfferSelectError";
    this.code = code;
  }
}

export type OfferScanNote = {
  readonly index: number;
  readonly disposition: "compatible" | "ignored" | "rejected";
  readonly reason: string;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEvmAddressString(value: unknown): value is string {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);
}

/**
 * Pre-filter without throwing on non-EVM assets (Solana/Stellar/etc.).
 */
export function scanAcceptForCompatibility(
  offer: unknown,
  index: number,
  target: {
    readonly network: BuyerSupportedNetwork;
    readonly eip712Name: string;
    readonly eip712Version: string;
    readonly maxAmountAtomic: string;
  },
): OfferScanNote & { readonly offer?: Record<string, unknown> } {
  if (!isPlainObject(offer)) {
    return {
      index,
      disposition: "ignored",
      reason: "accept entry not an object",
    };
  }
  if (offer.scheme !== APPROVED_X402_SCHEME) {
    return {
      index,
      disposition: "ignored",
      reason: `scheme ${String(offer.scheme)} ≠ exact`,
    };
  }
  const network = String(offer.network ?? "");
  if (!(BUYER_SUPPORTED_NETWORKS as readonly string[]).includes(network)) {
    return {
      index,
      disposition: "ignored",
      reason: `network ${network} outside buyer scope (checked before address)`,
    };
  }
  if (network !== target.network) {
    return {
      index,
      disposition: "ignored",
      reason: `network ${network} ≠ experiment ${target.network}`,
    };
  }
  const extra = offer.extra;
  if (!isPlainObject(extra)) {
    return {
      index,
      disposition: "ignored",
      reason: "extra missing",
    };
  }
  const method = extra.assetTransferMethod;
  if (method != null && method !== "eip3009") {
    return {
      index,
      disposition: "ignored",
      reason: `unsupported transfer method ${String(method)}`,
    };
  }
  if (typeof extra.name !== "string" || typeof extra.version !== "string") {
    return {
      index,
      disposition: "ignored",
      reason: "EIP-712 name/version missing",
    };
  }
  if (
    extra.name !== target.eip712Name ||
    extra.version !== target.eip712Version
  ) {
    return {
      index,
      disposition: "ignored",
      reason: `token domain ${extra.name}/${extra.version} ≠ ${target.eip712Name}/${target.eip712Version} (e.g. GatewayWalletBatched rejected)`,
    };
  }
  if (!isEvmAddressString(offer.asset) || !isEvmAddressString(offer.payTo)) {
    return {
      index,
      disposition: "ignored",
      reason: "asset/payTo not 20-byte EVM hex (checked after network/domain)",
    };
  }
  try {
    const approved = APPROVED_USDC_BY_NETWORK[target.network];
    if (!isAddressEqual(getAddress(offer.asset), getAddress(approved))) {
      return {
        index,
        disposition: "ignored",
        reason: "asset ≠ approved USDC for network",
      };
    }
  } catch {
    return {
      index,
      disposition: "ignored",
      reason: "asset checksum invalid",
    };
  }
  if (typeof offer.amount !== "string" || !/^[0-9]+$/.test(offer.amount)) {
    return {
      index,
      disposition: "rejected",
      reason: "malformed amount",
    };
  }
  try {
    if (BigInt(offer.amount) > BigInt(target.maxAmountAtomic)) {
      return {
        index,
        disposition: "ignored",
        reason: `amount ${offer.amount} > max ${target.maxAmountAtomic}`,
      };
    }
    if (offer.amount !== target.maxAmountAtomic) {
      return {
        index,
        disposition: "ignored",
        reason: `amount ${offer.amount} ≠ scoped exact ${target.maxAmountAtomic}`,
      };
    }
  } catch {
    return {
      index,
      disposition: "rejected",
      reason: "amount parse failed",
    };
  }
  return {
    index,
    disposition: "compatible",
    reason: "Base USDC exact/EIP-3009 with required domain",
    offer,
  };
}

export type CompatibleOfferSelection = {
  readonly pinned: PinnedPaymentOffer;
  readonly selectedIndex: number;
  readonly scanNotes: readonly OfferScanNote[];
  readonly compatibleCount: number;
};

/**
 * Select the single compatible Base USDC exact/EIP-3009 offer for a scope.
 * Fails closed on zero or ambiguous distinct matches.
 */
export function selectCompatibleOfferForScope(input: {
  readonly envelope: PaymentRequiredEnvelope;
  readonly scope: ExperimentScope;
}): CompatibleOfferSelection {
  const { envelope, scope } = input;
  if (envelope.x402Version !== APPROVED_X402_VERSION) {
    throw new CompatibleOfferSelectError(
      "UNSUPPORTED_X402_VERSION",
      `x402Version ${envelope.x402Version} ≠ ${APPROVED_X402_VERSION}`,
    );
  }
  if (!Array.isArray(envelope.accepts)) {
    throw new CompatibleOfferSelectError(
      "MALFORMED_ENVELOPE",
      "accepts is not an array",
    );
  }

  const target = {
    network: scope.network,
    eip712Name: scope.eip712Name,
    eip712Version: scope.eip712Version,
    maxAmountAtomic: scope.maxAmountAtomic,
  };

  const scanNotes: OfferScanNote[] = [];
  const compatible: { index: number; offer: Record<string, unknown> }[] = [];

  envelope.accepts.forEach((entry, index) => {
    const scanned = scanAcceptForCompatibility(entry, index, target);
    scanNotes.push({
      index: scanned.index,
      disposition: scanned.disposition,
      reason: scanned.reason,
    });
    if (scanned.disposition === "compatible" && scanned.offer) {
      compatible.push({ index, offer: scanned.offer });
    }
  });

  if (compatible.length === 0) {
    throw new CompatibleOfferSelectError(
      "NO_COMPATIBLE_OFFER",
      "no Base USDC exact/EIP-3009 offer matched experiment scope",
    );
  }

  const resourceUrl =
    typeof envelope.resource?.url === "string" ? envelope.resource.url : null;

  const pinnedList: { index: number; pinned: PinnedPaymentOffer }[] = [];
  for (const c of compatible) {
    try {
      const pinned = pinExactEip3009Offer({
        offer: c.offer,
        resourceUrl,
      });
      // Domain already filtered; enforce payTo/asset against scope (checksum).
      try {
        if (!isAddressEqual(getAddress(pinned.wirePayTo), scope.payTo)) {
          scanNotes.push({
            index: c.index,
            disposition: "ignored",
            reason: "wirePayTo ≠ scope after pin",
          });
          continue;
        }
        if (!isAddressEqual(getAddress(pinned.wireAsset), scope.asset)) {
          scanNotes.push({
            index: c.index,
            disposition: "ignored",
            reason: "wireAsset ≠ scope after pin",
          });
          continue;
        }
      } catch {
        scanNotes.push({
          index: c.index,
          disposition: "rejected",
          reason: "wire address invalid after pin",
        });
        continue;
      }
      pinnedList.push({ index: c.index, pinned });
    } catch (err) {
      scanNotes.push({
        index: c.index,
        disposition: "rejected",
        reason:
          err instanceof OfferPinError
            ? err.message
            : err instanceof Error
              ? err.message
              : String(err),
      });
    }
  }

  if (pinnedList.length === 0) {
    throw new CompatibleOfferSelectError(
      "NO_COMPATIBLE_OFFER",
      "compatible prefilter produced no pinable offer",
    );
  }

  // Ambiguity: distinct identities among pinable offers
  const identities = new Set(
    pinnedList.map((p) =>
      JSON.stringify({
        amount: p.pinned.amount,
        wireAsset: p.pinned.wireAsset,
        wirePayTo: p.pinned.wirePayTo,
        network: p.pinned.network,
        extraName: p.pinned.extra.name,
        extraVersion: p.pinned.extra.version,
        maxTimeoutSeconds: p.pinned.maxTimeoutSeconds,
      }),
    ),
  );
  if (identities.size > 1) {
    throw new CompatibleOfferSelectError(
      "AMBIGUOUS_COMPATIBLE_OFFERS",
      `ambiguous compatible offers (${identities.size} distinct identities)`,
    );
  }

  const selected = pinnedList[0]!;
  return {
    pinned: selected.pinned,
    selectedIndex: selected.index,
    scanNotes,
    compatibleCount: pinnedList.length,
  };
}
