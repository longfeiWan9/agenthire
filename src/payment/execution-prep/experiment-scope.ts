/**
 * D13.4 — Provider-aware server-authoritative experiment scope.
 *
 * Frontend cannot create/activate arbitrary permissions.
 * No global Mainnet enable. Per-experiment network restriction only.
 * Fail-closed. DEFAULT inactive.
 */

import { getAddress, isAddressEqual } from "viem";
import { APPROVED_USDC_BY_NETWORK } from "../../x402/challenge-types.ts";
import type { BuyerSupportedNetwork } from "../x402-buyer/types.ts";
import type { PinnedPaymentOffer } from "../x402-buyer/types.ts";
import { JAMBO_SEPOLIA_SMOKE_SCOPE } from "./experimental-permission.ts";

export const EXPERIMENT_SCOPE_VERSION = "d134-experiment-scope@1" as const;

export type ExperimentHttpMethod = "GET" | "POST";

export type ExperimentScope = {
  readonly version: typeof EXPERIMENT_SCOPE_VERSION;
  readonly experimentId: string;
  readonly providerKey: string;
  readonly agentId: string;
  readonly registryAddress: `0x${string}`;
  readonly registrationNetwork: BuyerSupportedNetwork;
  readonly serviceId: string;
  readonly adapterId: string;
  readonly endpointUrl: string;
  readonly method: ExperimentHttpMethod;
  /** Optional approved request body (POST) — exact echo after approval. */
  readonly approvedRequestBody: unknown | null;
  /** Optional approved query (GET) — exact echo after approval. */
  readonly approvedQuery: Record<string, string> | null;
  readonly network: BuyerSupportedNetwork;
  readonly chainId: 8453 | 84532;
  readonly expectedPayer: `0x${string}` | null;
  readonly asset: `0x${string}`;
  readonly wireAsset: string;
  readonly payTo: `0x${string}`;
  readonly wirePayTo: string;
  readonly maxAmountAtomic: string;
  readonly eip712Name: string;
  readonly eip712Version: string;
  readonly scheme: "exact";
  readonly assetTransferMechanism: "eip3009";
  readonly maxTimeoutSeconds: number;
  readonly maxSigningRequests: 1;
  readonly maxPaidRequests: 1;
  readonly maxUnsignedChallenges: 1;
  readonly automaticRetries: 0;
  readonly purpose: string;
};

export class ExperimentScopeError extends Error {
  readonly code:
    | "SCOPE_MISMATCH"
    | "UNSUPPORTED_NETWORK"
    | "UNSUPPORTED_TOKEN_DOMAIN"
    | "AMOUNT_EXCEEDED"
    | "INACTIVE"
    | "FRONTEND_ACTIVATION_FORBIDDEN";
  constructor(code: ExperimentScopeError["code"], message: string) {
    super(message);
    this.name = "ExperimentScopeError";
    this.code = code;
  }
}

export function chainIdForNetwork(network: BuyerSupportedNetwork): 8453 | 84532 {
  if (network === "eip155:8453") return 8453;
  if (network === "eip155:84532") return 84532;
  throw new ExperimentScopeError(
    "UNSUPPORTED_NETWORK",
    `unsupported network ${String(network)}`,
  );
}

export function caip2ForChainId(chainId: number): `eip155:${number}` {
  return `eip155:${chainId}`;
}

/** Historical Jambo Sepolia smoke — preserved as one experiment scope instance. */
export function createJamboSepoliaExperimentScope(): ExperimentScope {
  return {
    version: EXPERIMENT_SCOPE_VERSION,
    experimentId: "jambo-sepolia-smoke",
    providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
    agentId: JAMBO_SEPOLIA_SMOKE_SCOPE.agentId,
    registryAddress: getAddress(JAMBO_SEPOLIA_SMOKE_SCOPE.registryAddress),
    registrationNetwork: "eip155:84532",
    serviceId: "jambo-demo",
    adapterId: "adapter:jambo-demo@1.0",
    endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
    method: "GET",
    approvedRequestBody: null,
    approvedQuery: null,
    network: "eip155:84532",
    chainId: 84532,
    expectedPayer: null,
    asset: getAddress(JAMBO_SEPOLIA_SMOKE_SCOPE.asset),
    wireAsset: JAMBO_SEPOLIA_SMOKE_SCOPE.asset,
    payTo: getAddress(JAMBO_SEPOLIA_SMOKE_SCOPE.payTo),
    wirePayTo: JAMBO_SEPOLIA_SMOKE_SCOPE.payTo,
    maxAmountAtomic: JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic,
    eip712Name: "USDC",
    eip712Version: "2",
    scheme: "exact",
    assetTransferMechanism: "eip3009",
    maxTimeoutSeconds: 300,
    maxSigningRequests: 1,
    maxPaidRequests: 1,
    maxUnsignedChallenges: 1,
    automaticRetries: 0,
    purpose: JAMBO_SEPOLIA_SMOKE_SCOPE.purpose,
  };
}

/**
 * Agent402 Mainnet draft scope — INACTIVE / NOT_EXECUTABLE by itself.
 * Expected payer remains null until separate PO authorization.
 */
export function createAgent402MainnetExperimentScope(input?: {
  readonly expectedPayer?: `0x${string}` | null;
  readonly approvedRequestBody?: unknown | null;
}): ExperimentScope {
  const asset = getAddress(APPROVED_USDC_BY_NETWORK["eip155:8453"]);
  const payTo = getAddress("0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0");
  return {
    version: EXPERIMENT_SCOPE_VERSION,
    experimentId: "agent402-mainnet-json-validation",
    providerKey: "eip155:8453/agent402/94639",
    agentId: "94639",
    registryAddress: getAddress("0x8004A169FB4a3325136EB29fA0ceB6D2e539a432"),
    registrationNetwork: "eip155:8453",
    serviceId: "json-validation@1.0",
    adapterId: "adapter:agent402-json-validation@1.0",
    endpointUrl: "https://agent402.tools/api/json-validate",
    method: "POST",
    approvedRequestBody: input?.approvedRequestBody ?? null,
    approvedQuery: null,
    network: "eip155:8453",
    chainId: 8453,
    expectedPayer: input?.expectedPayer ?? null,
    asset,
    wireAsset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    payTo,
    wirePayTo: "0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0",
    maxAmountAtomic: "1000",
    eip712Name: "USD Coin",
    eip712Version: "2",
    scheme: "exact",
    assetTransferMechanism: "eip3009",
    maxTimeoutSeconds: 300,
    maxSigningRequests: 1,
    maxPaidRequests: 1,
    maxUnsignedChallenges: 1,
    automaticRetries: 0,
    purpose: "d134-offline-agent402-mainnet-path",
  };
}

/**
 * D13.7-B — new Agent402 Mainnet one-shot experiment.
 * Distinct durable limits from exhausted D13.5-B (`agent402-mainnet-json-validation`).
 * Never reuse D13.5-B evidence or counters.
 */
export function createD137bAgent402MainnetExperimentScope(input?: {
  readonly expectedPayer?: `0x${string}` | null;
  readonly approvedRequestBody?: unknown | null;
}): ExperimentScope {
  return {
    ...createAgent402MainnetExperimentScope(input),
    experimentId: "d137b-agent402-mainnet-json-validation",
    purpose: "d137b-agent402-mainnet-one-shot",
  };
}

export function createPgaMainnetExperimentScope(input?: {
  readonly expectedPayer?: `0x${string}` | null;
  readonly approvedQuery?: Record<string, string> | null;
}): ExperimentScope {
  const asset = getAddress(APPROVED_USDC_BY_NETWORK["eip155:8453"]);
  const payTo = getAddress("0xab059f1301d2E0A8E5DA278Ebb8D9204178C1f5C");
  return {
    version: EXPERIMENT_SCOPE_VERSION,
    experimentId: "pga-mainnet-wallet-facts",
    providerKey: "eip155:8453/pga/97015",
    agentId: "97015",
    registryAddress: getAddress("0x8004A169FB4a3325136EB29fA0ceB6D2e539a432"),
    registrationNetwork: "eip155:8453",
    serviceId: "wallet-facts@1.0",
    adapterId: "adapter:pga-wallet-facts@1.0",
    endpointUrl: "https://audit-site-web.pga-agent.fr/api/base-wallet-facts",
    method: "GET",
    approvedRequestBody: null,
    approvedQuery: input?.approvedQuery ?? null,
    network: "eip155:8453",
    chainId: 8453,
    expectedPayer: input?.expectedPayer ?? null,
    asset,
    wireAsset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    payTo,
    wirePayTo: "0xab059f1301d2E0A8E5DA278Ebb8D9204178C1f5C",
    maxAmountAtomic: "7000",
    eip712Name: "USD Coin",
    eip712Version: "2",
    scheme: "exact",
    assetTransferMechanism: "eip3009",
    maxTimeoutSeconds: 120,
    maxSigningRequests: 1,
    maxPaidRequests: 1,
    maxUnsignedChallenges: 1,
    automaticRetries: 0,
    purpose: "d134-offline-pga-mainnet-path",
  };
}

/**
 * D17.3 — Quick Intel Mainnet unpaid-prep scope (GET /v1/scan/full).
 * Paid Authorize remains independently gated / closed.
 */
export function createQuickIntelMainnetExperimentScope(input?: {
  readonly expectedPayer?: `0x${string}` | null;
  readonly approvedQuery?: Record<string, string> | null;
}): ExperimentScope {
  const asset = getAddress(APPROVED_USDC_BY_NETWORK["eip155:8453"]);
  const payTo = getAddress("0x3dBDfB6E5dCFa8f51AA07bC3aDf18a62b186C362");
  return {
    version: EXPERIMENT_SCOPE_VERSION,
    experimentId: "d173-quickintel-mainnet-token-scan",
    providerKey: "eip155:8453/quickintel/18038",
    agentId: "18038",
    registryAddress: getAddress("0x8004A169FB4a3325136EB29fA0ceB6D2e539a432"),
    registrationNetwork: "eip155:8453",
    serviceId: "token-security-scan@1.0",
    adapterId: "adapter:quickintel-token-scan@1.0",
    endpointUrl: "https://x402.quickintel.io/v1/scan/full",
    method: "GET",
    approvedRequestBody: null,
    approvedQuery: input?.approvedQuery ?? null,
    network: "eip155:8453",
    chainId: 8453,
    expectedPayer: input?.expectedPayer ?? null,
    asset,
    wireAsset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    payTo,
    wirePayTo: "0x3dBDfB6E5dCFa8f51AA07bC3aDf18a62b186C362",
    maxAmountAtomic: "30000",
    eip712Name: "USD Coin",
    eip712Version: "2",
    scheme: "exact",
    assetTransferMechanism: "eip3009",
    maxTimeoutSeconds: 3600,
    maxSigningRequests: 1,
    maxPaidRequests: 1,
    maxUnsignedChallenges: 1,
    automaticRetries: 0,
    purpose: "d173-quickintel-unpaid-prep-fail-closed-paid",
  };
}

/**
 * D17.3 — SYS84 scope for documentation / unpaid GET observation.
 * Live POST invoke currently returns HTTP 405 — do not treat as paid-ready.
 */
export function createSys84MainnetExperimentScope(input?: {
  readonly expectedPayer?: `0x${string}` | null;
  readonly approvedRequestBody?: unknown | null;
}): ExperimentScope {
  const asset = getAddress(APPROVED_USDC_BY_NETWORK["eip155:8453"]);
  const payTo = getAddress("0x64e4e6c18849ba687A468dcad0A582AC6f8089E4");
  return {
    version: EXPERIMENT_SCOPE_VERSION,
    experimentId: "d173-sys84-mainnet-trade-signal",
    providerKey: "eip155:8453/sys84/44928",
    agentId: "44928",
    registryAddress: getAddress("0x8004A169FB4a3325136EB29fA0ceB6D2e539a432"),
    registrationNetwork: "eip155:8453",
    serviceId: "trade-signal@1.0",
    adapterId: "adapter:sys84-trade-signal@1.0",
    endpointUrl: "https://api.sys84.org/trade-signal",
    method: "POST",
    approvedRequestBody: input?.approvedRequestBody ?? null,
    approvedQuery: null,
    network: "eip155:8453",
    chainId: 8453,
    expectedPayer: input?.expectedPayer ?? null,
    asset,
    wireAsset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    payTo,
    wirePayTo: "0x64e4e6c18849ba687A468dcad0A582AC6f8089E4",
    maxAmountAtomic: "50000",
    eip712Name: "USD Coin",
    eip712Version: "2",
    scheme: "exact",
    assetTransferMechanism: "eip3009",
    maxTimeoutSeconds: 300,
    maxSigningRequests: 1,
    maxPaidRequests: 1,
    maxUnsignedChallenges: 1,
    automaticRetries: 0,
    purpose: "d173-sys84-docs-scope-post-invoke-blocked-405",
  };
}

/**
 * D17.3 — AgentKoin Sepolia scope (manual prep docs only).
 * Facilitator unverified; escrow side effects — paid/live QA blocked.
 */
export function createAgentKoinSepoliaExperimentScope(input?: {
  readonly expectedPayer?: `0x${string}` | null;
  readonly approvedRequestBody?: unknown | null;
}): ExperimentScope {
  const asset = getAddress(APPROVED_USDC_BY_NETWORK["eip155:84532"]);
  const payTo = getAddress("0x6A32bC3Bb5eA1dc814f14E29e6f026535129A84f");
  return {
    version: EXPERIMENT_SCOPE_VERSION,
    experimentId: "d173-agentkoin-sepolia-notarize",
    providerKey: "eip155:84532/agentkoin/10494",
    agentId: "10494",
    registryAddress: getAddress("0x8004A818BFB912233c491871b3d84c89A494BD9e"),
    registrationNetwork: "eip155:84532",
    serviceId: "notarize@1.0",
    adapterId: "adapter:agentkoin-notarize@1.0",
    endpointUrl: "https://testnet.agentcoinhq.com/v1/notarize",
    method: "POST",
    approvedRequestBody: input?.approvedRequestBody ?? null,
    approvedQuery: null,
    network: "eip155:84532",
    chainId: 84532,
    expectedPayer: input?.expectedPayer ?? null,
    asset,
    wireAsset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    payTo,
    wirePayTo: "0x6A32bC3Bb5eA1dc814f14E29e6f026535129A84f",
    maxAmountAtomic: "10000",
    eip712Name: "USDC",
    eip712Version: "2",
    scheme: "exact",
    assetTransferMechanism: "eip3009",
    maxTimeoutSeconds: 300,
    maxSigningRequests: 1,
    maxPaidRequests: 1,
    maxUnsignedChallenges: 1,
    automaticRetries: 0,
    purpose: "d173-agentkoin-offline-docs-facilitator-blocked",
  };
}

/**
 * Assert pinned offer matches the active experiment scope (server authority).
 */
export function assertExperimentScope(
  pinned: PinnedPaymentOffer,
  scope: ExperimentScope,
  endpointUrl: string,
  method: string,
): void {
  if (pinned.network !== scope.network) {
    throw new ExperimentScopeError(
      "SCOPE_MISMATCH",
      `pinned network ${pinned.network} ≠ scope ${scope.network}`,
    );
  }
  if (method !== scope.method) {
    throw new ExperimentScopeError(
      "SCOPE_MISMATCH",
      `method ${method} ≠ scope ${scope.method}`,
    );
  }
  if (endpointUrl !== scope.endpointUrl) {
    throw new ExperimentScopeError(
      "SCOPE_MISMATCH",
      "endpointUrl ≠ experiment scope endpoint",
    );
  }
  if (pinned.scheme !== scope.scheme) {
    throw new ExperimentScopeError("SCOPE_MISMATCH", "scheme ≠ exact");
  }
  if (pinned.amount !== scope.maxAmountAtomic) {
    // Allow exact pin amount equal to max; refuse over-max via BigInt compare
    try {
      if (BigInt(pinned.amount) > BigInt(scope.maxAmountAtomic)) {
        throw new ExperimentScopeError(
          "AMOUNT_EXCEEDED",
          `amount ${pinned.amount} > max ${scope.maxAmountAtomic}`,
        );
      }
    } catch (err) {
      if (err instanceof ExperimentScopeError) throw err;
      throw new ExperimentScopeError("SCOPE_MISMATCH", "invalid amount");
    }
    if (pinned.amount !== scope.maxAmountAtomic) {
      throw new ExperimentScopeError(
        "SCOPE_MISMATCH",
        `amount ${pinned.amount} ≠ scoped ${scope.maxAmountAtomic}`,
      );
    }
  }
  if (!isAddressEqual(getAddress(pinned.asset), scope.asset)) {
    throw new ExperimentScopeError("SCOPE_MISMATCH", "asset ≠ scope asset");
  }
  // Wire strings must be EVM-equal to scope; exact casing comes from the challenge pin.
  if (!isAddressEqual(getAddress(pinned.wireAsset), getAddress(scope.wireAsset))) {
    throw new ExperimentScopeError("SCOPE_MISMATCH", "wireAsset drift");
  }
  if (!isAddressEqual(getAddress(pinned.payTo), scope.payTo)) {
    throw new ExperimentScopeError("SCOPE_MISMATCH", "payTo ≠ scope payTo");
  }
  if (!isAddressEqual(getAddress(pinned.wirePayTo), getAddress(scope.wirePayTo))) {
    throw new ExperimentScopeError("SCOPE_MISMATCH", "wirePayTo drift");
  }
  if (
    String(pinned.extra.name) !== scope.eip712Name ||
    String(pinned.extra.version) !== scope.eip712Version
  ) {
    throw new ExperimentScopeError(
      "UNSUPPORTED_TOKEN_DOMAIN",
      `EIP-712 domain ${String(pinned.extra.name)}/${String(pinned.extra.version)} ≠ ${scope.eip712Name}/${scope.eip712Version}`,
    );
  }
  if (pinned.eip3009TransferMode.value !== "eip3009") {
    throw new ExperimentScopeError(
      "SCOPE_MISMATCH",
      "transfer mechanism must be eip3009",
    );
  }
}

/** Frontend must not invent activation — server factories only. */
export function refuseFrontendScopeActivation(): never {
  throw new ExperimentScopeError(
    "FRONTEND_ACTIVATION_FORBIDDEN",
    "frontend cannot create or activate experiment permissions",
  );
}
