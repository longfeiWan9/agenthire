/**
 * One autonomous session is pinned to one network.
 * Base Sepolia keeps the QuickNode eth_blockNumber endpoint.
 * Base Mainnet keeps Agent402 JSON validation.
 * A Sepolia USDC balance is not mainnet funding.
 */

import { getAddress } from "viem";
import { APPROVED_USDC_BY_NETWORK } from "../../x402/challenge-types.ts";
import { usdcEip712DomainName } from "./eip3009-session-signer.ts";
import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
  G1_SERVICE_ENDPOINT,
} from "./eip3009-demo-session-constants.ts";

export const MVP_SESSION_PINS_VERSION = "d185b3-mvp-session-pins@1" as const;

/** Same payTo as the manual Agent402 exact offer. */
export const AGENT402_PAY_TO =
  "0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0" as const;

export const AGENT402_JSON_VALIDATE_ENDPOINT =
  "https://agent402.tools/api/json-validate" as const;

export type MvpSessionPins = {
  readonly kind: "quicknode-sepolia" | "agent402-mainnet";
  readonly chainId: 84532 | 8453;
  readonly chainIdHex: "0x14a34" | "0x2105";
  readonly network: "eip155:84532" | "eip155:8453";
  readonly networkLabel: "Base Sepolia" | "Base Mainnet";
  readonly asset: `0x${string}`;
  readonly recipient: `0x${string}`;
  readonly endpoint: string;
  /** EIP-712 domain name for this network's USDC. Mainnet is "USD Coin". */
  readonly eip712Name: "USDC" | "USD Coin";
};

export const SEPOLIA_QUICKNODE_PINS: MvpSessionPins = {
  kind: "quicknode-sepolia",
  chainId: 84532,
  chainIdHex: "0x14a34",
  network: "eip155:84532",
  networkLabel: "Base Sepolia",
  asset: G1_BASE_SEPOLIA_USDC,
  recipient: G1_APPROVED_RECIPIENT,
  endpoint: G1_SERVICE_ENDPOINT,
  eip712Name: usdcEip712DomainName({
    chainId: 84532,
    token: G1_BASE_SEPOLIA_USDC,
  }),
};

export const AGENT402_MAINNET_PINS: MvpSessionPins = {
  kind: "agent402-mainnet",
  chainId: 8453,
  chainIdHex: "0x2105",
  network: "eip155:8453",
  networkLabel: "Base Mainnet",
  asset: APPROVED_USDC_BY_NETWORK["eip155:8453"],
  recipient: AGENT402_PAY_TO,
  endpoint: AGENT402_JSON_VALIDATE_ENDPOINT,
  eip712Name: usdcEip712DomainName({
    chainId: 8453,
    token: APPROVED_USDC_BY_NETWORK["eip155:8453"],
  }),
};

export function pinsForChain(chainId: number): MvpSessionPins | null {
  if (chainId === 8453) return AGENT402_MAINNET_PINS;
  if (chainId === 84532) return SEPOLIA_QUICKNODE_PINS;
  return null;
}

function normalizeEndpoint(endpoint: string | null | undefined): string {
  return (endpoint ?? "").trim().replace(/\/+$/, "");
}

/**
 * Known service endpoints map to one pin set.
 * Unknown URLs (offline mock sellers) return null so the caller keeps the
 * session's own pins instead of guessing a network.
 */
export function pinsForServiceEndpoint(
  endpoint?: string | null,
): MvpSessionPins | null {
  const url = normalizeEndpoint(endpoint);
  if (!url) return SEPOLIA_QUICKNODE_PINS;
  if (url === normalizeEndpoint(AGENT402_JSON_VALIDATE_ENDPOINT)) {
    return AGENT402_MAINNET_PINS;
  }
  if (url === normalizeEndpoint(G1_SERVICE_ENDPOINT)) {
    return SEPOLIA_QUICKNODE_PINS;
  }
  return null;
}

export function recordMatchesPins(
  record: {
    readonly chainId: number;
    readonly asset: string;
    readonly allowedRecipient: string | null;
    readonly allowedServiceEndpoint: string | null;
  },
  pins: MvpSessionPins,
): boolean {
  if (record.chainId !== pins.chainId) return false;
  try {
    if (getAddress(record.asset) !== getAddress(pins.asset)) return false;
    if (
      !record.allowedRecipient ||
      getAddress(record.allowedRecipient) !== getAddress(pins.recipient)
    ) {
      return false;
    }
  } catch {
    return false;
  }
  return (
    normalizeEndpoint(record.allowedServiceEndpoint) ===
    normalizeEndpoint(pins.endpoint)
  );
}

/** Funded, armed, live session whose pins match Agent402 on Base Mainnet. */
export function autonomousMainnetSessionReady(
  record:
    | {
        readonly chainId: number;
        readonly asset: string;
        readonly allowedRecipient: string | null;
        readonly allowedServiceEndpoint: string | null;
        readonly sessionMode: string;
        readonly fundingStatus: string;
        readonly fundingSource: string;
        readonly signerRuntimeStatus: string;
      }
    | null
    | undefined,
): boolean {
  if (!record) return false;
  if (record.sessionMode !== "live") return false;
  if (record.fundingStatus !== "funded_confirmed") return false;
  if (record.fundingSource !== "on_chain") return false;
  if (record.signerRuntimeStatus !== "armed") return false;
  return recordMatchesPins(record, AGENT402_MAINNET_PINS);
}

/** Hire-screen network for a service. Unspecified stays the Sepolia QuickNode default. */
export function serviceChainForAutonomousHire(
  serviceNetwork: string | null | undefined,
): 8453 | 84532 | null {
  const raw = (serviceNetwork ?? "").trim();
  if (raw === "eip155:8453" || raw === "base" || /mainnet/i.test(raw)) {
    return 8453;
  }
  if (raw === "" || raw === "eip155:84532" || /sepolia/i.test(raw)) {
    return 84532;
  }
  return null;
}

export type HireSessionNetworkTone = "ready" | "missing" | "mismatch";

/**
 * Whether the armed session can pay this service, and the network name to show.
 * A Base Mainnet session stays Base Mainnet. A Sepolia session on Agent402
 * stays the Sepolia refusal.
 */
export function describeHireSessionNetwork(input: {
  readonly ready: boolean;
  readonly serviceNetwork?: string | null;
  readonly record?: {
    readonly chainId: number;
    readonly sessionId: string | null;
    readonly sessionAddress: string | null;
  } | null;
}): {
  readonly tone: HireSessionNetworkTone;
  readonly networkLabel: "Base Mainnet" | "Base Sepolia" | null;
  readonly lead: string;
} {
  const serviceChain = serviceChainForAutonomousHire(input.serviceNetwork);
  const record = input.record ?? null;
  const hasSession = Boolean(record?.sessionId || record?.sessionAddress);
  const sessionChain =
    record?.chainId === 8453 || record?.chainId === 84532
      ? record.chainId
      : null;
  const networkLabel =
    sessionChain === 8453
      ? "Base Mainnet"
      : sessionChain === 84532
        ? "Base Sepolia"
        : null;

  if (
    input.ready &&
    sessionChain != null &&
    serviceChain != null &&
    sessionChain === serviceChain
  ) {
    return {
      tone: "ready",
      networkLabel,
      lead: "Active payment session",
    };
  }

  if (serviceChain === 8453 && sessionChain === 84532 && hasSession) {
    return {
      tone: "mismatch",
      networkLabel: "Base Sepolia",
      lead: "The active session is on Base Sepolia.",
    };
  }

  if (!input.ready || !hasSession) {
    return {
      tone: "missing",
      networkLabel: null,
      lead: "No active payment session — ",
    };
  }

  return {
    tone: "mismatch",
    networkLabel,
    lead: "No active payment session compatible with this service’s network — ",
  };
}
