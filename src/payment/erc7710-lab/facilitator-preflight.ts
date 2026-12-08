/**
 * D15.3-B2 — Read-only MetaMask public facilitator preflight.
 * GET /supported and unpaid probes only. NO paid requests. NO public writes.
 */

import {
  METAMASK_FACILITATOR_ADDRESSES,
  METAMASK_FACILITATOR_ADDRESSES_DEV,
} from "@metamask/smart-accounts-kit/experimental";

export type FacilitatorHostProbe = {
  readonly id: string;
  readonly network: "eip155:84532" | "eip155:8453";
  readonly baseUrl: string;
  readonly supportedUrl: string;
  readonly environmentType: "prod-api" | "dev-api" | "unknown";
  readonly httpStatus: number | null;
  readonly reachable: boolean;
  readonly kinds: readonly string[];
  readonly networks: readonly string[];
  readonly erc7710Present: boolean;
  readonly assetTransferMethods: readonly string[];
  readonly facilitatorAddresses: readonly string[];
  readonly signers: readonly string[];
  readonly matchesSdkProd: boolean | null;
  readonly matchesSdkDev: boolean | null;
  readonly error?: string;
};

const HOSTS: readonly {
  readonly id: string;
  readonly network: "eip155:84532" | "eip155:8453";
  readonly baseUrl: string;
  readonly environmentType: "prod-api" | "dev-api";
}[] = [
  {
    id: "base-sepolia-api",
    network: "eip155:84532",
    baseUrl:
      "https://tx-sentinel-base-sepolia.api.cx.metamask.io/platform/v2/x402",
    environmentType: "prod-api",
  },
  {
    id: "base-sepolia-dev-api",
    network: "eip155:84532",
    baseUrl:
      "https://tx-sentinel-base-sepolia.dev-api.cx.metamask.io/platform/v2/x402",
    environmentType: "dev-api",
  },
  {
    id: "base-mainnet-api",
    network: "eip155:8453",
    baseUrl:
      "https://tx-sentinel-base-mainnet.api.cx.metamask.io/platform/v2/x402",
    environmentType: "prod-api",
  },
  {
    id: "base-mainnet-dev-api",
    network: "eip155:8453",
    baseUrl:
      "https://tx-sentinel-base-mainnet.dev-api.cx.metamask.io/platform/v2/x402",
    environmentType: "dev-api",
  },
] as const;

function normalizeAddress(value: string): string {
  return value.toLowerCase();
}

function extractAddresses(body: unknown): {
  kinds: string[];
  networks: string[];
  methods: string[];
  facilitatorAddresses: string[];
  signers: string[];
  erc7710: boolean;
} {
  const kinds: string[] = [];
  const networks: string[] = [];
  const methods = new Set<string>();
  const facilitatorAddresses = new Set<string>();
  const signers = new Set<string>();

  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (typeof obj.scheme === "string") kinds.push(obj.scheme);
    if (typeof obj.network === "string") networks.push(obj.network);
    if (typeof obj.kind === "string") kinds.push(obj.kind);
    const extra = obj.extra as Record<string, unknown> | undefined;
    const atm =
      extra?.assetTransferMethod ??
      obj.assetTransferMethod ??
      obj.assetTransferMethods;
    if (typeof atm === "string") methods.add(atm);
    if (Array.isArray(atm)) {
      for (const m of atm) if (typeof m === "string") methods.add(m);
    }
    const fas =
      extra?.facilitatorAddresses ??
      obj.facilitatorAddresses ??
      obj.signers;
    if (Array.isArray(fas)) {
      for (const a of fas) {
        if (typeof a === "string" && a.startsWith("0x")) {
          facilitatorAddresses.add(a);
          signers.add(a);
        }
      }
    }
    for (const v of Object.values(obj)) visit(v);
  };
  visit(body);
  const methodList = [...methods];
  return {
    kinds: [...new Set(kinds)],
    networks: [...new Set(networks)],
    methods: methodList,
    facilitatorAddresses: [...facilitatorAddresses],
    signers: [...signers],
    erc7710: methodList.some((m) => m.toLowerCase().includes("erc7710")),
  };
}

function addressesMatch(
  advertised: readonly string[],
  sdk: readonly string[],
): boolean {
  if (advertised.length === 0) return false;
  const sdkSet = new Set(sdk.map(normalizeAddress));
  return advertised.every((a) => sdkSet.has(normalizeAddress(a)));
}

export async function probeMetaMaskFacilitatorHosts(input?: {
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}): Promise<{
  readonly mode: "READ_ONLY / NO_PAID_REQUEST / NO_PUBLIC_WRITE";
  readonly sdkProdAddresses: readonly string[];
  readonly sdkDevAddresses: readonly string[];
  readonly hosts: readonly FacilitatorHostProbe[];
  readonly recommendation: string;
}> {
  const fetchImpl = input?.fetchImpl ?? fetch;
  const timeoutMs = input?.timeoutMs ?? 15_000;
  const hosts: FacilitatorHostProbe[] = [];

  for (const host of HOSTS) {
    const supportedUrl = `${host.baseUrl}/supported`;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetchImpl(supportedUrl, {
        method: "GET",
        signal: controller.signal,
        headers: { accept: "application/json" },
      });
      clearTimeout(timer);
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      const extracted = extractAddresses(body);
      hosts.push({
        id: host.id,
        network: host.network,
        baseUrl: host.baseUrl,
        supportedUrl,
        environmentType: host.environmentType,
        httpStatus: res.status,
        reachable: res.ok,
        kinds: extracted.kinds,
        networks: extracted.networks,
        erc7710Present: extracted.erc7710,
        assetTransferMethods: extracted.methods,
        facilitatorAddresses: extracted.facilitatorAddresses,
        signers: extracted.signers,
        matchesSdkProd: addressesMatch(
          extracted.facilitatorAddresses.length
            ? extracted.facilitatorAddresses
            : extracted.signers,
          METAMASK_FACILITATOR_ADDRESSES,
        ),
        matchesSdkDev: addressesMatch(
          extracted.facilitatorAddresses.length
            ? extracted.facilitatorAddresses
            : extracted.signers,
          METAMASK_FACILITATOR_ADDRESSES_DEV,
        ),
      });
    } catch (error) {
      hosts.push({
        id: host.id,
        network: host.network,
        baseUrl: host.baseUrl,
        supportedUrl,
        environmentType: host.environmentType,
        httpStatus: null,
        reachable: false,
        kinds: [],
        networks: [],
        erc7710Present: false,
        assetTransferMethods: [],
        facilitatorAddresses: [],
        signers: [],
        matchesSdkProd: null,
        matchesSdkDev: null,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const sepoliaApi = hosts.find((h) => h.id === "base-sepolia-api");
  const sepoliaDev = hosts.find((h) => h.id === "base-sepolia-dev-api");
  let recommendation =
    "Pin facilitator host by signer-set match to SDK constants, not reachability alone.";
  if (sepoliaApi?.matchesSdkProd) {
    recommendation =
      "Prefer Base Sepolia api host whose signers match METAMASK_FACILITATOR_ADDRESSES (prod trio).";
  } else if (sepoliaDev?.matchesSdkDev) {
    recommendation =
      "Base Sepolia dev-api matches METAMASK_FACILITATOR_ADDRESSES_DEV; use only if intentionally targeting the dev signer set.";
  }

  return {
    mode: "READ_ONLY / NO_PAID_REQUEST / NO_PUBLIC_WRITE",
    sdkProdAddresses: METAMASK_FACILITATOR_ADDRESSES,
    sdkDevAddresses: METAMASK_FACILITATOR_ADDRESSES_DEV,
    hosts,
    recommendation,
  };
}

export function assessLabPayloadCompatibility(): {
  readonly status: "SOURCE_SUPPORTED" | "NOT_DEMONSTRATED";
  readonly notes: readonly string[];
} {
  return {
    status: "NOT_DEMONSTRATED",
    notes: [
      "B1 lab payload shape matches MetaMask docs: { delegationManager, permissionContext, delegator } with extra.assetTransferMethod=erc7710.",
      "Redeemer intersection with facilitatorAddresses is implemented by createx402DelegationProvider.",
      "Public facilitator settle of a lab-signed payload was NOT executed (forbidden: no paid public requests).",
      "Exact public settlement compatibility remains NOT DEMONSTRATED until a PO-authorized tiny Sepolia payment.",
    ],
  };
}
