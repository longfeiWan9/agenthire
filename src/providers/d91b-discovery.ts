/**
 * D9.1-B — offline helpers for expanded ERC-8004 candidate discovery.
 *
 * Pure functions only. No RPC / HTTP / signing / payment.
 */

export type D91bKnownAgentKey = `${string}/${string}/${string}`;

export type D91bDiscoveredAgent = {
  readonly chainId: number | string;
  readonly registryAddress: string;
  readonly agentId: string | number;
  readonly name?: string | null;
  readonly ownerAddress?: string | null;
  readonly discoverySource?: string | null;
};

export const D91B_KNOWN_AGENT_KEYS = [
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639", // Agent402
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/19353", // Agent Zero
  "eip155:84532/0x8004A818BFB912233c491871b3d84c89A494BD9e/9136", // QuantJourney
] as const satisfies readonly D91bKnownAgentKey[];

export function normalizeRegistryAddress(address: string): string {
  return address.trim().toLowerCase();
}

export function buildD91bIdentityKey(input: {
  readonly chainId: number | string;
  readonly registryAddress: string;
  readonly agentId: string | number;
}): D91bKnownAgentKey {
  const caip2 =
    typeof input.chainId === "string" && input.chainId.startsWith("eip155:")
      ? input.chainId
      : `eip155:${input.chainId}`;
  return `${caip2}/${normalizeRegistryAddress(input.registryAddress)}/${String(input.agentId)}` as D91bKnownAgentKey;
}

export function isPreviouslyKnownAgent(
  input: {
    readonly chainId: number | string;
    readonly registryAddress: string;
    readonly agentId: string | number;
  },
  known: readonly string[] = D91B_KNOWN_AGENT_KEYS,
): boolean {
  const key = buildD91bIdentityKey(input).toLowerCase();
  return known.some((k) => k.toLowerCase() === key);
}

/**
 * Deduplicate by identity key; optionally collapse duplicate operator rows
 * when keepOnePerOwner is true (keeps first occurrence).
 */
export function dedupeDiscoveredAgents(
  agents: readonly D91bDiscoveredAgent[],
  options: {
    readonly excludeKnown?: boolean;
    readonly keepOnePerOwner?: boolean;
    readonly knownKeys?: readonly string[];
  } = {},
): {
  readonly unique: D91bDiscoveredAgent[];
  readonly excludedKnown: number;
  readonly duplicateIdentities: number;
  readonly duplicateOwnersCollapsed: number;
} {
  const excludeKnown = options.excludeKnown !== false;
  const known = options.knownKeys ?? D91B_KNOWN_AGENT_KEYS;
  const unique: D91bDiscoveredAgent[] = [];
  const seenIds = new Set<string>();
  const seenOwners = new Set<string>();
  let excludedKnown = 0;
  let duplicateIdentities = 0;
  let duplicateOwnersCollapsed = 0;

  for (const agent of agents) {
    if (
      excludeKnown &&
      isPreviouslyKnownAgent(
        {
          chainId: agent.chainId,
          registryAddress: agent.registryAddress,
          agentId: agent.agentId,
        },
        known,
      )
    ) {
      excludedKnown += 1;
      continue;
    }
    const idKey = buildD91bIdentityKey(agent).toLowerCase();
    if (seenIds.has(idKey)) {
      duplicateIdentities += 1;
      continue;
    }
    seenIds.add(idKey);
    if (options.keepOnePerOwner && agent.ownerAddress) {
      const owner = agent.ownerAddress.toLowerCase();
      if (seenOwners.has(owner)) {
        duplicateOwnersCollapsed += 1;
        continue;
      }
      seenOwners.add(owner);
    }
    unique.push(agent);
  }

  return {
    unique,
    excludedKnown,
    duplicateIdentities,
    duplicateOwnersCollapsed,
  };
}

export type D91bCapabilityRelevance = "HIGH" | "MEDIUM" | "LOW" | "UNKNOWN";

export function classifyCapabilityRelevance(text: string): D91bCapabilityRelevance {
  const t = text.toLowerCase();
  if (!t.trim()) return "UNKNOWN";
  if (
    /(wallet[- ]activity|wallet profile|wallet facts|transaction summar|portfolio|on-?chain intel|smart money|token analytics)/.test(
      t,
    )
  ) {
    return "HIGH";
  }
  if (
    /(research|audit|security|risk|market intel|token research|scam|honeypot|briefing)/.test(
      t,
    )
  ) {
    return "MEDIUM";
  }
  if (/(uuid|hash|weather|notarize|hello|utility|random)/.test(t)) {
    return "LOW";
  }
  return "UNKNOWN";
}

export type D91bX402EvidenceClass =
  | "advertised_only"
  | "informational_discovery"
  | "observed_http_402"
  | "structurally_compatible"
  | "ineligible_policy"
  | "none";

export function classifyX402Evidence(input: {
  readonly x402Advertised?: boolean | null;
  readonly httpStatus?: number | null;
  readonly challengeParseOk?: boolean | null;
  readonly structurallyCompatible?: boolean | null;
}): D91bX402EvidenceClass {
  if (input.structurallyCompatible) return "structurally_compatible";
  if (input.httpStatus === 402 && input.challengeParseOk) {
    return "ineligible_policy";
  }
  if (input.httpStatus === 402) return "observed_http_402";
  if (input.httpStatus === 200 && input.x402Advertised) {
    return "informational_discovery";
  }
  if (input.x402Advertised) return "advertised_only";
  return "none";
}
