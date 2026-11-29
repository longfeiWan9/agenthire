/**
 * PGA Agent wallet-facts@1.0 capability adapter (D9.4-B).
 *
 * Documented operation: GET /api/base-wallet-facts (operationId getBaseWalletFacts)
 * OpenAPI: https://audit-site-web.pga-agent.fr/openapi.json
 *
 * Distinct from wallet-activity-summary@1.0 (no blockRange / metrics).
 * executionMode: offlineFixtureOnly — adapter registration ≠ live payment.
 * STRICTLY_OFFLINE adapter surface — no paid HTTP / signing / PAYMENT-SIGNATURE.
 */

import { createHash } from "node:crypto";
import { err, ok } from "./validation.ts";
import type {
  CapabilityAdapter,
  InvocationDescription,
  ValidationResult,
} from "./types.ts";

export const WALLET_FACTS_TASK_TYPE = "wallet-facts" as const;
export const WALLET_FACTS_TASK_VERSION = "1.0" as const;
export const WALLET_FACTS_TASK_ID = "wallet-facts@1.0" as const;
export const WALLET_FACTS_ADAPTER_ID = "adapter:pga-wallet-facts@1.0" as const;
export const WALLET_FACTS_CAPABILITY_ID = "cap:pga-wallet-facts@1.0" as const;
export const WALLET_FACTS_PROVIDER_KEY = "eip155:8453/pga/97015" as const;
export const WALLET_FACTS_SERVICE_KEY =
  "service:pga:getBaseWalletFacts" as const;
export const WALLET_FACTS_PROVIDER_AGENT_ID = "97015" as const;
export const WALLET_FACTS_REGISTRATION_NETWORK = "eip155:8453" as const;
export const WALLET_FACTS_SUPPORTED_NETWORK = "eip155:8453" as const;
export const WALLET_FACTS_METHOD = "GET" as const;
export const WALLET_FACTS_BASE_URL =
  "https://audit-site-web.pga-agent.fr" as const;
export const WALLET_FACTS_PATH = "/api/base-wallet-facts" as const;
export const WALLET_FACTS_ENDPOINT_URL =
  `${WALLET_FACTS_BASE_URL}${WALLET_FACTS_PATH}` as const;
export const WALLET_FACTS_OPERATION_ID = "getBaseWalletFacts" as const;

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export type WalletFactsNetwork = typeof WALLET_FACTS_SUPPORTED_NETWORK | "base";

export type WalletFactsInput = {
  readonly address: `0x${string}`;
  /** Optional; must be Base Mainnet when present. */
  readonly network?: WalletFactsNetwork;
};

export type WalletFactsBalances = {
  readonly eth: number;
  readonly usdc: number;
};

export type WalletFactsOutput = {
  readonly address: string;
  readonly chain: string;
  readonly chain_id: number;
  readonly type: string;
  readonly first_transaction: unknown;
  readonly transaction_count: number;
  readonly balances: WalletFactsBalances;
  readonly top_tokens: readonly unknown[];
  readonly contracts_created: unknown;
  readonly sources: readonly unknown[];
  readonly generated_at: string;
  readonly disclaimer: string;
};

export type ConstructedWalletFactsRequest = {
  readonly method: typeof WALLET_FACTS_METHOD;
  readonly endpointUrl: typeof WALLET_FACTS_ENDPOINT_URL;
  readonly path: typeof WALLET_FACTS_PATH;
  readonly operationId: typeof WALLET_FACTS_OPERATION_ID;
  readonly query: { readonly address: `0x${string}` };
  readonly requestUrl: string;
  readonly headers: { readonly Accept: "application/json" };
  readonly requestDigest: string;
  readonly notes: readonly string[];
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeNetwork(
  raw: unknown,
): ValidationResult<WalletFactsNetwork | undefined> {
  if (raw === undefined || raw === null || raw === "") {
    return ok(undefined);
  }
  if (typeof raw !== "string") {
    return err("invalidNetwork", "network must be a string when provided");
  }
  const n = raw.trim().toLowerCase();
  if (
    n === "base" ||
    n === "eip155:8453" ||
    n === "8453" ||
    n === "base-mainnet"
  ) {
    return ok(n === "base" ? "base" : WALLET_FACTS_SUPPORTED_NETWORK);
  }
  return err(
    "unsupportedNetwork",
    `wallet-facts@1.0 supports Base Mainnet only; got "${raw}"`,
  );
}

export function validateWalletFactsInput(
  input: unknown,
): ValidationResult<WalletFactsInput> {
  if (!isPlainObject(input)) {
    return err("invalidType", "input must be an object");
  }
  if ("fromBlock" in input || "toBlock" in input || "metrics" in input) {
    return err(
      "activitySummaryRejected",
      "wallet-facts@1.0 rejects blockRange/metrics — not wallet-activity-summary@1.0",
    );
  }
  const addressRaw = input.address;
  if (typeof addressRaw !== "string") {
    return err("invalidAddress", "address must be a string");
  }
  const address = addressRaw.trim();
  if (!ADDRESS_RE.test(address)) {
    return err(
      "invalidAddress",
      "address must match ^0x[0-9a-fA-F]{40}$ (documented OpenAPI pattern)",
    );
  }
  const network = normalizeNetwork(input.network);
  if (!network.ok) return network;
  return ok({
    address: address as `0x${string}`,
    ...(network.value !== undefined ? { network: network.value } : {}),
  });
}

export function constructWalletFactsRequest(
  input: WalletFactsInput,
): ConstructedWalletFactsRequest {
  const requestUrl = `${WALLET_FACTS_ENDPOINT_URL}?address=${encodeURIComponent(input.address)}`;
  const requestDigest = createHash("sha256")
    .update(
      JSON.stringify({
        method: WALLET_FACTS_METHOD,
        url: WALLET_FACTS_ENDPOINT_URL,
        query: { address: input.address },
        network: input.network ?? WALLET_FACTS_SUPPORTED_NETWORK,
      }),
    )
    .digest("hex");
  return {
    method: WALLET_FACTS_METHOD,
    endpointUrl: WALLET_FACTS_ENDPOINT_URL,
    path: WALLET_FACTS_PATH,
    operationId: WALLET_FACTS_OPERATION_ID,
    query: { address: input.address },
    requestUrl,
    headers: { Accept: "application/json" },
    requestDigest,
    notes: [
      "Documented PGA getBaseWalletFacts — GET query address only",
      "No PAYMENT-SIGNATURE attached; unpaid quotation path only",
      "Not wallet-activity-summary@1.0",
    ],
  };
}

export function describeWalletFactsInvocation(
  input: WalletFactsInput,
): InvocationDescription {
  const constructed = constructWalletFactsRequest(input);
  return {
    taskType: WALLET_FACTS_TASK_TYPE,
    taskVersion: WALLET_FACTS_TASK_VERSION,
    capabilityId: WALLET_FACTS_CAPABILITY_ID,
    method: constructed.method,
    url: constructed.requestUrl,
    interfaceDocumented: true,
    notes: constructed.notes,
  };
}

export function validateWalletFactsOutput(
  output: unknown,
): ValidationResult<WalletFactsOutput> {
  if (!isPlainObject(output)) {
    return err("invalidType", "output must be an object");
  }
  const required = [
    "address",
    "chain",
    "chain_id",
    "type",
    "first_transaction",
    "transaction_count",
    "balances",
    "top_tokens",
    "contracts_created",
    "sources",
    "generated_at",
    "disclaimer",
  ] as const;
  for (const field of required) {
    if (!(field in output)) {
      return err("missingField", `documented required field missing: ${field}`);
    }
  }
  if (typeof output.address !== "string" || !ADDRESS_RE.test(output.address)) {
    return err("invalidAddress", "output.address must match documented pattern");
  }
  if (typeof output.chain !== "string") {
    return err("invalidChain", "output.chain must be a string");
  }
  if (typeof output.chain_id !== "number") {
    return err("invalidChainId", "output.chain_id must be a number");
  }
  if (typeof output.type !== "string") {
    return err("invalidTypeField", "output.type must be a string");
  }
  if (typeof output.transaction_count !== "number") {
    return err(
      "invalidTransactionCount",
      "output.transaction_count must be a number",
    );
  }
  if (!isPlainObject(output.balances)) {
    return err("invalidBalances", "output.balances must be an object");
  }
  if (
    typeof output.balances.eth !== "number" ||
    typeof output.balances.usdc !== "number"
  ) {
    return err(
      "invalidBalances",
      "output.balances.eth and balances.usdc must be numbers",
    );
  }
  if (!Array.isArray(output.top_tokens)) {
    return err("invalidTopTokens", "output.top_tokens must be an array");
  }
  if (!Array.isArray(output.sources)) {
    return err("invalidSources", "output.sources must be an array");
  }
  if (typeof output.generated_at !== "string") {
    return err("invalidGeneratedAt", "output.generated_at must be a string");
  }
  if (typeof output.disclaimer !== "string") {
    return err("invalidDisclaimer", "output.disclaimer must be a string");
  }
  return ok({
    address: output.address,
    chain: output.chain,
    chain_id: output.chain_id,
    type: output.type,
    first_transaction: output.first_transaction,
    transaction_count: output.transaction_count,
    balances: {
      eth: output.balances.eth,
      usdc: output.balances.usdc,
    },
    top_tokens: output.top_tokens,
    contracts_created: output.contracts_created,
    sources: output.sources,
    generated_at: output.generated_at,
    disclaimer: output.disclaimer,
  });
}

/** Offline response fixture loader helper — clearly synthetic. */
export function buildOfflineWalletFactsFixtureResponse(args: {
  readonly address: `0x${string}`;
}): WalletFactsOutput {
  return {
    address: args.address,
    chain: "base",
    chain_id: 8453,
    type: "eoa",
    first_transaction: {
      hash: "0x0000000000000000000000000000000000000000000000000000000000000001",
      block: 1,
      timestamp: "1970-01-01T00:00:00Z",
    },
    transaction_count: 0,
    balances: { eth: 0, usdc: 0 },
    top_tokens: [],
    contracts_created: {
      count: null,
      count_in_scanned_window: 0,
      latest: [],
    },
    sources: [
      {
        name: "OFFLINE FIXTURE — NOT A LIVE PROVIDER RESPONSE",
        fetched_at: "1970-01-01T00:00:00Z",
      },
    ],
    generated_at: "1970-01-01T00:00:00Z",
    disclaimer: "information, not investment advice",
  };
}

export const pgaWalletFactsAdapter: CapabilityAdapter<
  WalletFactsInput,
  WalletFactsOutput
> = {
  meta: {
    adapterId: WALLET_FACTS_ADAPTER_ID,
    capabilityId: WALLET_FACTS_CAPABILITY_ID,
    taskType: WALLET_FACTS_TASK_TYPE,
    taskVersion: WALLET_FACTS_TASK_VERSION,
    executionMode: "offlineFixtureOnly",
  },
  advertisement: {
    capabilityId: WALLET_FACTS_CAPABILITY_ID,
    providerKey: WALLET_FACTS_PROVIDER_KEY,
    serviceKey: WALLET_FACTS_SERVICE_KEY,
    advertised: true,
    discoveryEvidenceId: "d92b-pga-capability-assessment",
  },
  interfaceDocumentation: {
    interfaceDocumented: true,
    method: WALLET_FACTS_METHOD,
    url: WALLET_FACTS_ENDPOINT_URL,
    requestSchema: "OpenAPI query.address ^0x[0-9a-fA-F]{40}$",
    responseSchema:
      "OpenAPI 200 required: address,chain,chain_id,type,first_transaction,transaction_count,balances,top_tokens,contracts_created,sources,generated_at,disclaimer",
    note: "PGA getBaseWalletFacts — distinct from wallet-activity-summary@1.0",
  },
  executionAuthorization: {
    approvedForNetworkExecution: false,
    reason:
      "D9.4-B offlineFixtureOnly / NO_LIVE_PAYMENT — hire preparation only",
  },
  validateInput: validateWalletFactsInput,
  describeInvocation: describeWalletFactsInvocation,
  validateOutput: validateWalletFactsOutput,
};
