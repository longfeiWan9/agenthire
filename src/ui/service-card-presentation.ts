/**
 * D18.4-B — Purchasable Web3 service-card presentation helpers.
 *
 * Distinguishes pricing provenance. Never labels historical pricing as a
 * guaranteed current price. Never fabricates fees.
 */

import type { AdvertisedServiceSample } from "./advertised-capabilities.ts";
import {
  paymentAvailabilityForIdentity,
  type ServicePaymentAvailability,
} from "./service-payment-availability.ts";
import type { IndependentX402ServiceEntry } from "../marketplace/independent-x402-catalog.ts";
import { validateSafeHttpsUri } from "../marketplace/discovery-safe-metadata.ts";

export type ServiceFeeProvenance =
  | "fresh-verified-quote"
  | "previously-observed"
  | "advertised"
  | "estimated"
  | "unknown";

export type ServiceCardFee = {
  readonly amountHuman: string;
  readonly caption: string;
  readonly provenance: ServiceFeeProvenance;
  readonly provenanceLabel: string;
};

export type ServiceCardEndpoint = {
  readonly method: string;
  readonly pathLabel: string;
  readonly copyValue: string;
  readonly docsHref: string | null;
};

export type ServiceCardStatusKind = "ready" | "other";

export type ServiceCardModel = {
  readonly serviceId: string;
  readonly name: string;
  readonly description: string;
  readonly iconGlyph: string;
  readonly fee: ServiceCardFee;
  readonly networkLabel: string;
  readonly paymentProtocol: string;
  readonly paymentMethodLabel: string;
  readonly endpoint: ServiceCardEndpoint | null;
  readonly availability: ServicePaymentAvailability;
  readonly catalogIntegration: boolean;
  readonly taskPreparationAvailable: boolean;
  readonly liveExecutionAvailable: boolean;
  readonly prepareHref: string | null;
  readonly prepareDisabledReason: string | null;
  /** Visual status chip next to the service name. */
  readonly statusKind: ServiceCardStatusKind;
  /** Primary ready service — light highlight + filled CTA. */
  readonly highlighted: boolean;
};

function feeFromHistorical(label: string | null): ServiceCardFee {
  if (!label || !label.trim()) {
    return {
      amountHuman: "Not available",
      caption: "Estimated fee",
      provenance: "unknown",
      provenanceLabel: "No verified pricing available",
    };
  }
  // Strip trailing "(historical)" style annotations for the prominent amount.
  const amount = label.replace(/\s*\(.*?\)\s*$/, "").trim() || label;
  return {
    amountHuman: amount,
    caption: "Estimated fee",
    provenance: "previously-observed",
    provenanceLabel:
      "Previously observed or advertised fee — not a fresh quote guarantee. Final payment requirements come from a fresh x402 quote.",
  };
}

function endpointFromSample(
  service: AdvertisedServiceSample,
  absoluteBase?: string | null,
): ServiceCardEndpoint | null {
  const method = (service.method || "").trim().toUpperCase();
  const path = (service.path || "").trim();
  if (!method || !path) return null;
  const pathLabel = `${method} ${path}`;
  let docsHref: string | null = null;
  if (absoluteBase) {
    try {
      const joined = new URL(path, absoluteBase).toString();
      const safe = validateSafeHttpsUri(joined);
      docsHref = safe.ok ? safe.href : null;
    } catch {
      docsHref = null;
    }
  }
  return {
    method,
    pathLabel,
    copyValue: pathLabel,
    docsHref,
  };
}

export function buildPrepareHireHref(args: {
  readonly identityKey: string;
  readonly serviceId: string;
}): string {
  const params = new URLSearchParams();
  params.set("agent", args.identityKey);
  params.set("service", args.serviceId);
  return `/hire/prepare?${params.toString()}`;
}

export function presentReadyServiceCard(args: {
  readonly identityKey: string;
  readonly service: AdvertisedServiceSample;
  readonly networkLabel: string;
  readonly historicalQuoteLabel: string | null;
  readonly absoluteEndpointBase?: string | null;
  readonly highlighted?: boolean;
}): ServiceCardModel {
  const availability = paymentAvailabilityForIdentity(args.identityKey);
  const liveExecutionAvailable = availability.state === "available";
  const fee = feeFromHistorical(args.historicalQuoteLabel);

  return {
    serviceId: args.service.id,
    name: args.service.name,
    description: args.service.description,
    iconGlyph: "{}",
    fee,
    networkLabel: args.networkLabel,
    paymentProtocol: "x402",
    paymentMethodLabel: availability.manualPayment
      ? "Manual"
      : availability.autonomousPayment
        ? "Autonomous"
        : "Unavailable",
    endpoint: endpointFromSample(args.service, args.absoluteEndpointBase),
    availability: {
      ...availability,
      label: liveExecutionAvailable
        ? "Manual payment supported"
        : availability.label,
    },
    catalogIntegration: true,
    taskPreparationAvailable: true,
    liveExecutionAvailable,
    prepareHref: buildPrepareHireHref({
      identityKey: args.identityKey,
      serviceId: args.service.id,
    }),
    prepareDisabledReason: null,
    statusKind: "ready",
    highlighted: args.highlighted === true,
  };
}

export function presentIndependentX402ServiceCard(
  entry: IndependentX402ServiceEntry,
): ServiceCardModel {
  const pathLabel = `POST ${new URL(entry.endpointUrl).pathname || "/"}`;
  const docs = entry.docsUrl
    ? validateSafeHttpsUri(entry.docsUrl)
    : { ok: false as const, reason: "missing" };

  return {
    serviceId: entry.serviceId,
    name: "Latest block number",
    description:
      "JSON-RPC eth_blockNumber through QuickNode’s x402 gateway. Payment settles on Base Sepolia.",
    iconGlyph: "#",
    fee: {
      amountHuman: entry.observedFee.amountHuman,
      caption: "Estimated fee",
      provenance: "previously-observed",
      provenanceLabel: entry.observedFee.provenanceLabel,
    },
    networkLabel: entry.networkLabel,
    paymentProtocol: entry.paymentProtocol,
    paymentMethodLabel: "Autonomous / Manual",
    endpoint: {
      method: entry.endpointMethod,
      pathLabel,
      copyValue: entry.endpointUrl,
      docsHref: docs.ok ? docs.href : null,
    },
    availability: {
      state: "unavailable",
      label: "Autonomous payment historically verified — live execution gated",
      limitation:
        "Preparation is available. Live paid execution stays gated for this session (D18.4-C).",
      manualPayment: true,
      autonomousPayment: true,
    },
    catalogIntegration: true,
    taskPreparationAvailable: true,
    liveExecutionAvailable: false,
    prepareHref: buildPrepareHireHref({
      identityKey: entry.identityKey,
      serviceId: entry.serviceId,
    }),
    prepareDisabledReason: null,
    statusKind: "ready",
    highlighted: true,
  };
}

/**
 * Advertised-only / other service — same compact row layout, no prepare CTA
 * that appears executable.
 */
export function presentOtherServiceCard(args: {
  readonly service: AdvertisedServiceSample;
  readonly networkLabel: string;
  readonly historicalQuoteLabel: string | null;
  readonly absoluteEndpointBase?: string | null;
}): ServiceCardModel {
  const fee = feeFromHistorical(args.historicalQuoteLabel);
  return {
    serviceId: args.service.id,
    name: args.service.name,
    description: args.service.description,
    iconGlyph: "{}",
    fee,
    networkLabel: args.networkLabel,
    paymentProtocol: "x402",
    paymentMethodLabel: "Unavailable",
    endpoint: endpointFromSample(args.service, args.absoluteEndpointBase),
    availability: {
      state: "unavailable",
      label: "Advertised only",
      limitation: "Not available to hire through AgentHire.",
      manualPayment: false,
      autonomousPayment: false,
    },
    catalogIntegration: false,
    taskPreparationAvailable: false,
    liveExecutionAvailable: false,
    prepareHref: null,
    prepareDisabledReason: "Not available through AgentHire",
    statusKind: "other",
    highlighted: false,
  };
}

/** Absolute HTTPS base for Agent402 endpoint docs (known integration). */
export const AGENT402_ENDPOINT_BASE = "https://agent402.tools/" as const;
