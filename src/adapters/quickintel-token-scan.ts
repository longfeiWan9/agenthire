/**
 * Quick Intel token security scan adapter (D17.2-C).
 *
 * Documented unpaid path: GET /v1/scan/full?chain=&address=
 * Evidence: d91b-probe-quickintel-scan + D17.2-C C2 probes.
 * executionMode: offlineFixtureOnly — registration ≠ live payment.
 * Findings are labelled fixtures — not a safety guarantee.
 */

import { createHash } from "node:crypto";
import { validateEvmAddress } from "./evm-address.ts";
import { err, ok } from "./validation.ts";
import type {
  CapabilityAdapter,
  InvocationDescription,
  ValidationResult,
} from "./types.ts";

export const QUICKINTEL_SCAN_TASK_TYPE = "token-security-scan" as const;
export const QUICKINTEL_SCAN_TASK_VERSION = "1.0" as const;
export const QUICKINTEL_SCAN_TASK_ID = "token-security-scan@1.0" as const;
export const QUICKINTEL_SCAN_ADAPTER_ID =
  "adapter:quickintel-token-scan@1.0" as const;
export const QUICKINTEL_SCAN_CAPABILITY_ID =
  "cap:quickintel-token-scan@1.0" as const;
export const QUICKINTEL_SCAN_PROVIDER_KEY =
  "eip155:8453/quickintel/18038" as const;
export const QUICKINTEL_SCAN_SERVICE_KEY =
  "service:quickintel:scan-full" as const;
export const QUICKINTEL_SCAN_PROVIDER_AGENT_ID = "18038" as const;
export const QUICKINTEL_SCAN_REGISTRATION_NETWORK = "eip155:8453" as const;
export const QUICKINTEL_SCAN_METHOD = "GET" as const;
export const QUICKINTEL_SCAN_ENDPOINT_URL =
  "https://x402.quickintel.io/v1/scan/full" as const;
export const QUICKINTEL_SCAN_OPERATION_ID = "scanFull" as const;

export type QuickIntelScanInput = {
  readonly chain: string;
  readonly address: `0x${string}`;
};

export type QuickIntelScanOutput = {
  readonly tokenDetails: Record<string, unknown>;
  readonly tokenDynamicDetails: Record<string, unknown>;
  readonly isScam: unknown;
  readonly contractVerified: unknown;
  readonly quickiAudit: Record<string, unknown>;
  readonly fixtureLabel: "OFFLINE_FIXTURE_NOT_LIVE_PROVIDER_RESPONSE";
  readonly disclaimer: string;
};

export type ConstructedQuickIntelScanRequest = {
  readonly method: typeof QUICKINTEL_SCAN_METHOD;
  readonly endpointUrl: typeof QUICKINTEL_SCAN_ENDPOINT_URL;
  readonly path: "/v1/scan/full";
  readonly operationId: typeof QUICKINTEL_SCAN_OPERATION_ID;
  readonly query: { readonly chain: string; readonly address: `0x${string}` };
  readonly requestUrl: string;
  readonly headers: { readonly Accept: "application/json" };
  readonly requestDigest: string;
  readonly notes: readonly string[];
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateQuickIntelScanInput(
  input: unknown,
): ValidationResult<QuickIntelScanInput> {
  if (!isPlainObject(input)) {
    return err("invalidType", "input must be an object");
  }
  if (typeof input.chain !== "string" || !input.chain.trim()) {
    return err("invalidChain", "chain is required (e.g. base)");
  }
  const chain = input.chain.trim().toLowerCase();
  if (!(chain === "base" || chain === "eip155:8453" || chain === "8453")) {
    return err(
      "unsupportedChain",
      `Quick Intel scan integration supports Base only; got "${input.chain}"`,
    );
  }
  const address = validateEvmAddress(input.address);
  if (!address.ok) return address;
  return ok({ chain: chain === "base" ? "base" : "base", address: address.value });
}

export function constructQuickIntelScanRequest(
  input: QuickIntelScanInput,
): ConstructedQuickIntelScanRequest {
  const query = { chain: input.chain, address: input.address };
  const requestUrl = `${QUICKINTEL_SCAN_ENDPOINT_URL}?chain=${encodeURIComponent(query.chain)}&address=${encodeURIComponent(query.address)}`;
  const requestDigest = createHash("sha256")
    .update(JSON.stringify({ method: QUICKINTEL_SCAN_METHOD, url: QUICKINTEL_SCAN_ENDPOINT_URL, query }))
    .digest("hex");
  return {
    method: QUICKINTEL_SCAN_METHOD,
    endpointUrl: QUICKINTEL_SCAN_ENDPOINT_URL,
    path: "/v1/scan/full",
    operationId: QUICKINTEL_SCAN_OPERATION_ID,
    query,
    requestUrl,
    headers: { Accept: "application/json" },
    requestDigest,
    notes: [
      "Observed unpaid GET contract (d91b + D17.2-C C2) — not POST",
      "No PAYMENT-SIGNATURE attached; unpaid quotation / offline fixture only",
      "Findings are not a safety guarantee",
    ],
  };
}

export function describeQuickIntelScanInvocation(
  input: QuickIntelScanInput,
): InvocationDescription {
  const constructed = constructQuickIntelScanRequest(input);
  return {
    taskType: QUICKINTEL_SCAN_TASK_TYPE,
    taskVersion: QUICKINTEL_SCAN_TASK_VERSION,
    capabilityId: QUICKINTEL_SCAN_CAPABILITY_ID,
    method: constructed.method,
    url: constructed.requestUrl,
    interfaceDocumented: true,
    notes: constructed.notes,
  };
}

export function validateQuickIntelScanOutput(
  output: unknown,
): ValidationResult<QuickIntelScanOutput> {
  if (!isPlainObject(output)) {
    return err("invalidType", "output must be an object");
  }
  for (const field of [
    "tokenDetails",
    "tokenDynamicDetails",
    "quickiAudit",
  ] as const) {
    if (!isPlainObject(output[field])) {
      return err("missingField", `documented field missing/object: ${field}`);
    }
  }
  return ok({
    tokenDetails: output.tokenDetails as Record<string, unknown>,
    tokenDynamicDetails: output.tokenDynamicDetails as Record<string, unknown>,
    isScam: output.isScam ?? null,
    contractVerified: output.contractVerified ?? null,
    quickiAudit: output.quickiAudit as Record<string, unknown>,
    fixtureLabel: "OFFLINE_FIXTURE_NOT_LIVE_PROVIDER_RESPONSE",
    disclaimer:
      typeof output.disclaimer === "string"
        ? output.disclaimer
        : "Scan findings only — not a security guarantee",
  });
}

export function buildOfflineQuickIntelScanFixtureResponse(args: {
  readonly address: `0x${string}`;
}): QuickIntelScanOutput {
  return {
    tokenDetails: {
      tokenName: "OFFLINE FIXTURE",
      tokenSymbol: "FIX",
      tokenDecimals: 18,
      tokenSupply: 0,
      address: args.address,
    },
    tokenDynamicDetails: {
      is_Honeypot: false,
      buy_Tax: "0.0",
      sell_Tax: "0.0",
      transfer_Tax: "0.0",
    },
    isScam: null,
    contractVerified: false,
    quickiAudit: {
      contract_Renounced: false,
      hidden_Owner: false,
      is_Proxy: false,
      can_Mint: false,
      can_Blacklist: false,
      has_Scams: false,
    },
    fixtureLabel: "OFFLINE_FIXTURE_NOT_LIVE_PROVIDER_RESPONSE",
    disclaimer:
      "OFFLINE FIXTURE — NOT A LIVE PROVIDER RESPONSE. Findings are not a safety guarantee.",
  };
}

export const quickIntelTokenScanAdapter: CapabilityAdapter<
  QuickIntelScanInput,
  QuickIntelScanOutput
> = {
  meta: {
    adapterId: QUICKINTEL_SCAN_ADAPTER_ID,
    capabilityId: QUICKINTEL_SCAN_CAPABILITY_ID,
    taskType: QUICKINTEL_SCAN_TASK_TYPE,
    taskVersion: QUICKINTEL_SCAN_TASK_VERSION,
    executionMode: "offlineFixtureOnly",
  },
  advertisement: {
    capabilityId: QUICKINTEL_SCAN_CAPABILITY_ID,
    providerKey: QUICKINTEL_SCAN_PROVIDER_KEY,
    serviceKey: QUICKINTEL_SCAN_SERVICE_KEY,
    advertised: true,
    discoveryEvidenceId: "d91b-probe-quickintel-scan",
  },
  interfaceDocumentation: {
    interfaceDocumented: true,
    method: QUICKINTEL_SCAN_METHOD,
    url: QUICKINTEL_SCAN_ENDPOINT_URL,
    requestSchema: "query { chain: 'base', address: 0x…40 }",
    responseSchema:
      "{ tokenDetails, tokenDynamicDetails, isScam, contractVerified, quickiAudit }",
    note: "Quick Intel GET scan/full — offline fixture only; not a safety guarantee",
  },
  executionAuthorization: {
    approvedForNetworkExecution: false,
    reason:
      "D17.2-C offlineFixtureOnly / NO_LIVE_PAYMENT — hire preparation only",
  },
  validateInput: validateQuickIntelScanInput,
  describeInvocation: describeQuickIntelScanInvocation,
  validateOutput: validateQuickIntelScanOutput,
};
