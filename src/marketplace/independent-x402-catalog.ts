/**
 * D18.4-B — Independent x402 services (outside ERC-8004 registration catalog).
 *
 * Small source-aware extension: curated, known integrations only.
 * Never invents ERC-8004 agent IDs, registries, or registration links.
 * Refresh of the ERC-8004 catalog must not remove or duplicate these entries.
 *
 * NO_LIVE_PAYMENT / NO_SIGNING / NO_FABRICATED_ERC8004
 */

import {
  buildQuickNodeJsonRpcBody,
  getCuratedDemoService,
} from "../demo/curated-demo-services.ts";

export const INDEPENDENT_X402_CATALOG_SOURCE =
  "independent-x402-integration" as const;

export type CatalogSourceKind = "erc-8004" | "independent-x402";

export type IndependentX402ServiceEntry = {
  readonly catalogSourceKind: "independent-x402";
  /** Stable Discover identity key — not an ERC-8004 identityKey. */
  readonly identityKey: string;
  readonly providerKey: string;
  readonly displayName: string;
  /** Empty — independent services have no ERC-8004 agent id. */
  readonly agentId: string;
  /** Payment / discovery network for filtering (not an ERC-8004 registration). */
  readonly registrationNetwork: string;
  readonly networkLabel: string;
  readonly serviceCategory: string;
  readonly advertisedDescription: string;
  readonly shortDescription: string;
  readonly selectedOperationLabel: string;
  readonly discoverySource: typeof INDEPENDENT_X402_CATALOG_SOURCE;
  readonly sourceLabel: "Independent x402 service";
  readonly hirePrep: "hire-prep-available";
  readonly hirePrepLabel: "Ready to hire";
  readonly integrationKind: "independent-x402";
  readonly adapterImplemented: true;
  readonly jamboOfflineBridge: false;
  readonly historicalVerifiedHire: true;
  readonly x402Advertised: true;
  readonly paymentNetwork: "eip155:84532";
  readonly paymentProtocol: "x402";
  readonly supportedPaymentModes: readonly ("manual" | "autonomous")[];
  readonly observedFee: {
    readonly amountHuman: string;
    readonly label: "previously-observed";
    readonly feeLabel: string;
    readonly provenanceLabel: string;
  };
  readonly officialWebsite: string | null;
  readonly docsUrl: string | null;
  readonly endpointUrl: string;
  readonly endpointMethod: string;
  readonly supportedOperation: "eth_blockNumber";
  readonly rpcTargetLabel: string;
  readonly serviceId: string;
  readonly notes: readonly string[];
};

export const QUICKNODE_INDEPENDENT_IDENTITY_KEY =
  "independent-x402/quicknode/0g-galileo" as const;

export const QUICKNODE_INDEPENDENT_SERVICE_ID =
  "quicknode-eth-block-number" as const;

/**
 * Payment settles on Base Sepolia. The x402 gateway path is 0g-galileo —
 * do not describe it as Base Sepolia chain data merely because payment settles there.
 */
export function listIndependentX402Services(): readonly IndependentX402ServiceEntry[] {
  const latest = getCuratedDemoService("quicknode-0g-galileo-latest-block");
  if (!latest) return [];

  return [
    {
      catalogSourceKind: "independent-x402",
      identityKey: QUICKNODE_INDEPENDENT_IDENTITY_KEY,
      providerKey: "independent-x402/quicknode/0g-galileo",
      displayName: "QuickNode",
      agentId: "",
      registrationNetwork: "eip155:84532",
      networkLabel: "Base Sepolia",
      serviceCategory: "protocol-demonstration",
      advertisedDescription:
        "Independent x402-gated JSON-RPC gateway. Supported hire operation: eth_blockNumber. Payment settles on Base Sepolia; the gateway path is 0g-galileo.",
      shortDescription:
        "x402 JSON-RPC eth_blockNumber via QuickNode (payment on Base Sepolia).",
      selectedOperationLabel: "eth_blockNumber",
      discoverySource: INDEPENDENT_X402_CATALOG_SOURCE,
      sourceLabel: "Independent x402 service",
      hirePrep: "hire-prep-available",
      hirePrepLabel: "Ready to hire",
      integrationKind: "independent-x402",
      adapterImplemented: true,
      jamboOfflineBridge: false,
      historicalVerifiedHire: true,
      x402Advertised: true,
      paymentNetwork: "eip155:84532",
      paymentProtocol: "x402",
      supportedPaymentModes: ["manual", "autonomous"],
      observedFee: {
        amountHuman: "0.001 USDC",
        label: "previously-observed",
        feeLabel: "Previously observed fee",
        provenanceLabel:
          "Historical verified autonomous paid evidence on Base Sepolia — not a fresh quote guarantee.",
      },
      officialWebsite: "https://www.quicknode.com/",
      docsUrl: "https://www.quicknode.com/docs",
      endpointUrl: latest.endpoint,
      endpointMethod: "POST",
      supportedOperation: "eth_blockNumber",
      rpcTargetLabel: "0g-galileo (x402 gateway)",
      serviceId: QUICKNODE_INDEPENDENT_SERVICE_ID,
      notes: [
        "Not an ERC-8004 registered agent.",
        "Do not fabricate agent ID, registry, owner, or registration links.",
        "Supported live preparation path is eth_blockNumber only.",
        buildQuickNodeJsonRpcBody("eth_blockNumber").method,
      ],
    },
  ];
}

export function getIndependentX402ServiceByIdentityKey(
  identityKey: string,
): IndependentX402ServiceEntry | null {
  const key = identityKey.trim().toLowerCase();
  return (
    listIndependentX402Services().find(
      (s) => s.identityKey.toLowerCase() === key,
    ) ?? null
  );
}

export function isIndependentX402IdentityKey(identityKey: string): boolean {
  return identityKey.trim().toLowerCase().startsWith("independent-x402/");
}
