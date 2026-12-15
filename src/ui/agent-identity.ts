/**
 * D18.4-B — Agent Identity presentation for Discover details.
 *
 * ERC-8004 fields shown only when a reliable value exists.
 * Registration is not endorsement. Never invent metadata or guess
 * third-party discovery URL structures.
 *
 * OFFLINE_ONLY / NO_FABRICATED_METADATA
 */

import {
  IDENTITY_REGISTRY_ADDRESSES,
} from "../config/chains.ts";
import {
  getIndependentX402ServiceByIdentityKey,
  isIndependentX402IdentityKey,
  type IndependentX402ServiceEntry,
} from "../marketplace/independent-x402-catalog.ts";
import { validateSafeHttpsUri } from "../marketplace/discovery-safe-metadata.ts";
import type { Day9ExplorerPresentation } from "./day9-explorer.ts";

export type AgentIdentityLinkKind =
  | "registry-contract"
  | "provider-website"
  | "service-docs";

export type AgentIdentityLink = {
  readonly kind: AgentIdentityLinkKind;
  readonly label: string;
  readonly href: string;
};

export type Erc8004AgentIdentityView = {
  readonly kind: "erc-8004";
  readonly heading: "Agent Identity";
  readonly agentId: string;
  readonly identityStandard: "ERC-8004";
  readonly registrationNetwork: string;
  readonly networkLabel: string;
  readonly identityRegistry: string;
  readonly identityRegistryShort: string;
  readonly registrationOwner: string | null;
  readonly discoverySource: string;
  readonly registrationMetadataReference: string | null;
  readonly officialWebsite: string | null;
  readonly supportedInterfaces: readonly string[];
  readonly endorsementNote: string;
  readonly links: readonly AgentIdentityLink[];
};

export type IndependentX402IdentityView = {
  readonly kind: "independent-x402";
  readonly heading: "Provider identity";
  readonly providerName: string;
  readonly serviceIdentity: string;
  readonly discoverySource: string;
  readonly sourceLabel: "Independent x402 service";
  readonly officialWebsite: string | null;
  readonly docsUrl: string | null;
  readonly paymentNetwork: string;
  readonly paymentProtocol: string;
  readonly supportedOperation: string;
  readonly endorsementNote: string;
  readonly links: readonly AgentIdentityLink[];
};

export type AgentIdentityView =
  | Erc8004AgentIdentityView
  | IndependentX402IdentityView;

function shortenAddress(address: string): string {
  if (address.length < 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function parseErc8004IdentityKey(identityKey: string): {
  readonly network: string;
  readonly registry: string;
  readonly agentId: string;
  readonly chainId: 8453 | 84532 | null;
} | null {
  const parts = identityKey.split("/");
  if (parts.length !== 3) return null;
  const [network, registry, agentId] = parts;
  if (!network || !registry || !agentId) return null;
  if (!/^0x[a-fA-F0-9]{40}$/.test(registry)) return null;
  if (!/^\d+$/.test(agentId)) return null;
  let chainId: 8453 | 84532 | null = null;
  if (network === "eip155:8453" || network.endsWith(":8453")) chainId = 8453;
  if (network === "eip155:84532" || network.endsWith(":84532")) chainId = 84532;
  return { network, registry, agentId, chainId };
}

function expectedRegistryForChain(
  chainId: 8453 | 84532,
): string {
  return chainId === 8453
    ? IDENTITY_REGISTRY_ADDRESSES.baseMainnet
    : IDENTITY_REGISTRY_ADDRESSES.baseSepolia;
}

function explorerRegistryUrl(
  chainId: 8453 | 84532,
  registry: string,
): string {
  const base =
    chainId === 8453
      ? "https://basescan.org"
      : "https://sepolia.basescan.org";
  return `${base}/address/${registry}`;
}

/** Known safe provider websites keyed by provider/agent — never from untrusted metadata. */
const KNOWN_PROVIDER_WEBSITES: Readonly<Record<string, string>> = {
  "94639:eip155:8453": "https://agent402.tools/",
};

const KNOWN_SERVICE_DOCS: Readonly<Record<string, string>> = {
  "94639:eip155:8453": "https://agent402.tools/",
};

function safeHttps(url: string | null | undefined): string | null {
  if (!url) return null;
  const v = validateSafeHttpsUri(url);
  return v.ok ? v.href : null;
}

export function buildErc8004AgentIdentity(args: {
  readonly identityKey: string;
  readonly discoverySource: string;
  readonly registrationOwner?: string | null;
  readonly supportedInterfaces?: readonly string[];
}): Erc8004AgentIdentityView | null {
  const parsed = parseErc8004IdentityKey(args.identityKey);
  if (!parsed || parsed.chainId == null) return null;

  const expected = expectedRegistryForChain(parsed.chainId);
  if (parsed.registry.toLowerCase() !== expected.toLowerCase()) {
    // Refuse mismatched registry/network pairs — do not invent explorer links.
    return null;
  }

  const networkLabel =
    parsed.chainId === 8453 ? "Base Mainnet" : "Base Sepolia";
  const websiteKey = `${parsed.agentId}:${parsed.network}`;
  const officialWebsite = safeHttps(KNOWN_PROVIDER_WEBSITES[websiteKey] ?? null);
  const docs = safeHttps(KNOWN_SERVICE_DOCS[websiteKey] ?? null);

  const links: AgentIdentityLink[] = [
    {
      kind: "registry-contract",
      label: "View registration on explorer",
      href: explorerRegistryUrl(parsed.chainId, parsed.registry),
    },
  ];
  if (officialWebsite) {
    links.push({
      kind: "provider-website",
      label: "Official agent website",
      href: officialWebsite,
    });
  }
  if (docs && docs !== officialWebsite) {
    links.push({
      kind: "service-docs",
      label: "Service documentation",
      href: docs,
    });
  }

  return {
    kind: "erc-8004",
    heading: "Agent Identity",
    agentId: parsed.agentId,
    identityStandard: "ERC-8004",
    registrationNetwork: parsed.network,
    networkLabel,
    identityRegistry: parsed.registry,
    identityRegistryShort: shortenAddress(parsed.registry),
    registrationOwner: args.registrationOwner?.trim() || null,
    discoverySource: args.discoverySource,
    registrationMetadataReference: null,
    officialWebsite,
    supportedInterfaces: args.supportedInterfaces ?? [],
    endorsementNote:
      "ERC-8004 registration indicates an on-chain identity record. It is not an endorsement of quality, trust, security, x402 compatibility, or settlement history.",
    links,
  };
}

export function buildIndependentX402Identity(
  entry: IndependentX402ServiceEntry,
): IndependentX402IdentityView {
  const links: AgentIdentityLink[] = [];
  const website = safeHttps(entry.officialWebsite);
  const docs = safeHttps(entry.docsUrl);
  if (website) {
    links.push({
      kind: "provider-website",
      label: "Official website",
      href: website,
    });
  }
  if (docs) {
    links.push({
      kind: "service-docs",
      label: "Service documentation",
      href: docs,
    });
  }

  return {
    kind: "independent-x402",
    heading: "Provider identity",
    providerName: entry.displayName,
    serviceIdentity: entry.providerKey,
    discoverySource: entry.discoverySource,
    sourceLabel: "Independent x402 service",
    officialWebsite: website,
    docsUrl: docs,
    paymentNetwork: entry.networkLabel,
    paymentProtocol: entry.paymentProtocol,
    supportedOperation: entry.supportedOperation,
    endorsementNote:
      "Independent x402 integration — not an ERC-8004 registered agent. No fabricated agent ID, registry, or registration link.",
    links,
  };
}

export function resolveAgentIdentityView(args: {
  readonly identityKey: string;
  readonly agent?: Pick<
    Day9ExplorerPresentation,
    "discoverySource" | "agentId" | "registrationNetwork"
  > | null;
}): AgentIdentityView | null {
  if (isIndependentX402IdentityKey(args.identityKey)) {
    const entry = getIndependentX402ServiceByIdentityKey(args.identityKey);
    return entry ? buildIndependentX402Identity(entry) : null;
  }
  return buildErc8004AgentIdentity({
    identityKey: args.identityKey,
    discoverySource: args.agent?.discoverySource ?? "day9-tracked-inventory",
  });
}
