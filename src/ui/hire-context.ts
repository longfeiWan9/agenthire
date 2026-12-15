/**
 * D11.4-C4 — Server-validated contextual hire session from Discover.
 *
 * URL/client params are untrusted hints. Relationships must resolve against
 * the offline catalog + advertised capability summary (adapter-backed ready
 * services only). Does not authorize payment/eligibility/execution.
 *
 * OFFLINE_ONLY / NO_PAYMENT / NO_SIGNING
 */

import {
  getAdvertisedCapabilitySummaryForIdentity,
  type AdvertisedServiceSample,
} from "./advertised-capabilities.ts";
import {
  getDiscoverAgentByIdentityKey,
  isSafeDiscoverIdentityKey,
  type Day9ExplorerPresentation,
  type Day9UserFacingStatus,
} from "./day9-explorer.ts";

export type HireServiceKind =
  | "wallet-facts"
  | "json-validation"
  | "protocol-demo"
  | "jambo-historical"
  | "token-security-scan"
  | "trade-signal"
  | "notarize"
  | "quicknode-block-number";

export type ValidatedHireContext = {
  readonly ok: true;
  readonly identityKey: string;
  readonly providerKey: string;
  readonly displayName: string;
  readonly registrationNetwork: string;
  readonly networkLabel: string;
  readonly serviceId: string;
  readonly serviceName: string;
  readonly serviceDescription: string;
  readonly adapterId: string | null;
  readonly hireServiceKind: HireServiceKind;
  readonly seedText: string;
  readonly requiredInputs: readonly string[];
  /** Never prefill structured inputs from URL — assistant must collect them. */
  readonly structuredInputs: Record<string, unknown>;
};

export type HireContextResolution =
  | ValidatedHireContext
  | {
      readonly ok: false;
      readonly reason: string;
    };

const SERVICE_KIND_BY_ID: Record<string, HireServiceKind> = {
  "json-validate": "json-validation",
  "base-wallet-facts": "wallet-facts",
  "protocol-demo": "protocol-demo",
  "jambo-historical": "jambo-historical",
  "scan-full": "token-security-scan",
  "trade-signal": "trade-signal",
  notarize: "notarize",
};

function seedTextFor(
  agent: Day9ExplorerPresentation & Day9UserFacingStatus,
  service: AdvertisedServiceSample,
  kind: HireServiceKind,
): string {
  switch (kind) {
    case "json-validation":
      return `Validate this JSON with ${agent.displayName} (${service.name}).`;
    case "wallet-facts":
      return `Get wallet facts with ${agent.displayName} (${service.name}).`;
    case "protocol-demo":
      return `Prepare Jambo protocol-demo fresh hire request with ${agent.displayName}.`;
    case "jambo-historical":
      return `Inspect historical verified Jambo hire for ${agent.displayName}.`;
    case "token-security-scan":
      return `Scan a Base token with ${agent.displayName} (${service.name}). Findings are not a safety guarantee.`;
    case "trade-signal":
      return `Request a trade signal with ${agent.displayName} (${service.name}). Signal only — AgentHire does not trade.`;
    case "notarize":
      return `Prepare a notarize hire with ${agent.displayName} (${service.name}). Acknowledgement is not verified notarization.`;
    case "quicknode-block-number":
      return `Get the latest block number via ${agent.displayName} (eth_blockNumber).`;
  }
}

function requiredInputsFor(kind: HireServiceKind): readonly string[] {
  switch (kind) {
    case "json-validation":
      return ["data", "schema"];
    case "wallet-facts":
      return ["address"];
    case "token-security-scan":
      return ["address", "chain"];
    case "trade-signal":
      return ["symbol", "chain"];
    case "notarize":
      return ["sha256"];
    case "protocol-demo":
    case "jambo-historical":
    case "quicknode-block-number":
      return [];
  }
}

/**
 * Resolve untrusted Discover → Hire deep-link params against offline evidence.
 */
export function resolveHireContext(args: {
  readonly agentIdentityKey?: string | null;
  readonly serviceId?: string | null;
  readonly repoRoot?: string;
}): HireContextResolution {
  const identityKey = (args.agentIdentityKey ?? "").trim();
  const serviceId = (args.serviceId ?? "").trim();
  if (!identityKey || !serviceId) {
    return { ok: false, reason: "missing_agent_or_service" };
  }
  if (!isSafeDiscoverIdentityKey(identityKey)) {
    return { ok: false, reason: "unsafe_identity_key" };
  }

  const agent = getDiscoverAgentByIdentityKey(identityKey, args.repoRoot);
  if (agent == null) {
    return { ok: false, reason: "unknown_agent" };
  }

  // Historical inspect is a special secondary action on Jambo, not a hire-prep service id.
  if (serviceId === "jambo-historical") {
    if (agent.hirePrep !== "historical-and-hire-prep") {
      return { ok: false, reason: "historical_inspect_unavailable" };
    }
    return {
      ok: true,
      identityKey: agent.identityKey,
      providerKey: agent.providerKey,
      displayName: agent.displayName,
      registrationNetwork: agent.registrationNetwork,
      networkLabel: agent.networkLabel,
      serviceId,
      serviceName: "Historical verified settlement",
      serviceDescription:
        "Inspect prior verified Jambo settlement evidence (not a new hire).",
      adapterId: null,
      hireServiceKind: "jambo-historical",
      seedText: seedTextFor(agent, {
        id: serviceId,
        name: "Historical verified settlement",
        description: "",
        method: "GET",
        path: "/api/demo",
        status: "historical-and-hire-prep",
      }, "jambo-historical"),
      requiredInputs: [],
      structuredInputs: {},
    };
  }

  const summary = getAdvertisedCapabilitySummaryForIdentity(
    identityKey,
    args.repoRoot,
  );
  const ready =
    summary?.hirePrepServices.find((s) => s.id === serviceId) ?? null;
  if (ready == null) {
    return { ok: false, reason: "service_not_hire_prep" };
  }
  if (ready.status === "advertised-only") {
    return { ok: false, reason: "advertised_only_not_hire_prep" };
  }

  const kind = SERVICE_KIND_BY_ID[serviceId];
  if (!kind || kind === "jambo-historical") {
    return { ok: false, reason: "unsupported_service_mapping" };
  }

  // Adapter presence is required for ready classification (except Jambo prep bridge).
  if (kind !== "protocol-demo" && !ready.adapterId) {
    return { ok: false, reason: "missing_adapter_relationship" };
  }

  return {
    ok: true,
    identityKey: agent.identityKey,
    providerKey: agent.providerKey,
    displayName: agent.displayName,
    registrationNetwork: agent.registrationNetwork,
    networkLabel: agent.networkLabel,
    serviceId: ready.id,
    serviceName: ready.name,
    serviceDescription: ready.description,
    adapterId: ready.adapterId ?? null,
    hireServiceKind: kind,
    seedText: seedTextFor(agent, ready, kind),
    requiredInputs: requiredInputsFor(kind),
    structuredInputs: {},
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
