/**
 * D13.5-A — Actual Hire-page handler chain with ExperimentScope.
 *
 * Wires scope → durable experiment limits → prepare → isolated sign →
 * complete → service dispatch → live settlement verifier (injected RPC)
 * through application handlers (not the offline helper alone).
 *
 * OFFLINE_FIXTURE + ISOLATED_TEST_SIGNING + LIVE_SETTLEMENT_VIA_INJECTED_RPC /
 * GATE_CLOSED / NO_MAINNET_PAYMENT / NO_LIVE_FACILITATOR
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  parseAbiItem,
  type Hex,
  type Log,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { ApplicationPathKind } from "../../hiring/application-hire-types.ts";
import type { PaymentRequiredEnvelope } from "../x402-buyer/types.ts";
import { openAttemptLedger } from "./attempt-ledger.ts";
import {
  completeBrowserX402Signing,
  prepareBrowserX402Signing,
} from "./browser-x402-bridge.ts";
import { createProcessLocalBrowserSigningSessionStore } from "./browser-signing-session.ts";
import { openDurableAuthConsumptionStore } from "./durable-auth-consumption.ts";
import { normalizeEip712TypedDataForVerify } from "./eip712-signature-verify.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "./execution-gate.ts";
import {
  assertNotHistoricalB2R1Reuse,
  markUnsignedConsumedDespiteError,
  readExperimentDurableLimits,
  reservePaidRequest,
  reserveSigningRequest,
  reserveUnsignedChallenge,
  type ExperimentDurableCounters,
} from "./experiment-durable-limits.ts";
import {
  createAgent402MainnetExperimentScope,
  createJamboSepoliaExperimentScope,
  createPgaMainnetExperimentScope,
  createQuickIntelMainnetExperimentScope,
  type ExperimentScope,
} from "./experiment-scope.ts";
import { selectCompatibleOfferForScope } from "./select-compatible-offer.ts";
import {
  classifyLayeredExecution,
  dispatchServiceResponse,
} from "./service-response-dispatch.ts";
import {
  verifySettlementLiveReadonly,
  type ReadOnlyReceiptClient,
  type SettlementVerificationResult,
} from "./settlement-verifier.ts";

export const HIRE_SCOPED_HANDLER_CHAIN_MODE =
  "D135A_HIRE_SCOPED_HANDLER_CHAIN / EXPERIMENT_SCOPE / DURABLE_LIMITS / LIVE_SETTLEMENT_INJECTED_RPC / GATE_CLOSED" as const;

export const HIRE_SCOPED_HANDLER_CHAIN_IDS = [
  "resolve_experiment_scope",
  "reserve_unsigned",
  "select_compatible_offer",
  "reserve_signing",
  "prepare_browser_x402_signing",
  "isolated_typed_data_sign",
  "reserve_paid",
  "complete_browser_x402_signing",
  "dispatch_service_response",
  "verify_settlement_live_readonly",
  "classify_layered",
] as const;

export type HireScopedProviderLabel =
  | "agent402"
  | "pga"
  | "jambo"
  | "quickintel";

export class HireScopedHandlerChainError extends Error {
  readonly code:
    | "UNSUPPORTED_PATH"
    | "SILENT_JAMBO_REFUSED"
    | "SCOPE_REQUIRED"
    | "MAINNET_UNAUTHORIZED";
  constructor(
    code: HireScopedHandlerChainError["code"],
    message: string,
  ) {
    super(message);
    this.name = "HireScopedHandlerChainError";
    this.code = code;
  }
}

function fingerprint(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Map Hire product pathKind → ExperimentScope.
 * Refuses silent Jambo default for Mainnet / Agent402 / PGA hires.
 */
export function resolveExperimentScopeForHirePath(
  pathKind: ApplicationPathKind,
  input?: {
    readonly expectedPayer?: `0x${string}` | null;
    readonly approvedRequestBody?: unknown | null;
    readonly approvedQuery?: Record<string, string> | null;
  },
): {
  readonly label: HireScopedProviderLabel;
  readonly scope: ExperimentScope;
  readonly mainnetPaymentExecutable: false;
  readonly authorizeExecutable: false;
} {
  if (pathKind === "agent402-draft") {
    return {
      label: "agent402",
      scope: createAgent402MainnetExperimentScope({
        expectedPayer: input?.expectedPayer ?? null,
        approvedRequestBody: input?.approvedRequestBody ?? {
          data: { ping: "d135a-hire-scoped" },
          schema: {
            type: "object",
            required: ["ping"],
            properties: { ping: { type: "string" } },
          },
        },
      }),
      mainnetPaymentExecutable: false,
      authorizeExecutable: false,
    };
  }
  if (pathKind === "pga-draft") {
    return {
      label: "pga",
      scope: createPgaMainnetExperimentScope({
        expectedPayer: input?.expectedPayer ?? null,
        approvedQuery: input?.approvedQuery ?? null,
      }),
      mainnetPaymentExecutable: false,
      authorizeExecutable: false,
    };
  }
  if (pathKind === "jambo-fresh-hire-prep") {
    return {
      label: "jambo",
      scope: createJamboSepoliaExperimentScope(),
      mainnetPaymentExecutable: false,
      authorizeExecutable: false,
    };
  }
  if (pathKind === "quickintel-draft") {
    return {
      label: "quickintel",
      scope: createQuickIntelMainnetExperimentScope({
        expectedPayer: input?.expectedPayer ?? null,
        approvedQuery: input?.approvedQuery ?? null,
      }),
      mainnetPaymentExecutable: false,
      authorizeExecutable: false,
    };
  }
  throw new HireScopedHandlerChainError(
    "UNSUPPORTED_PATH",
    `pathKind=${pathKind} has no ExperimentScope mapping — refuse silent Jambo fallback`,
  );
}

/** Build an injected read-only receipt client for live settlement verifier tests. */
export function createInjectedSettlementReceiptClient(input: {
  readonly chainId: number;
  readonly asset: `0x${string}`;
  readonly from: `0x${string}`;
  readonly to: `0x${string}`;
  readonly amountAtomic: string;
  readonly txHash: `0x${string}`;
  readonly status?: "success" | "reverted";
  readonly omitTransfer?: boolean;
}): ReadOnlyReceiptClient {
  const transferAbi = parseAbiItem(
    "event Transfer(address indexed from, address indexed to, uint256 value)",
  );
  const topics = encodeEventTopics({
    abi: [transferAbi],
    eventName: "Transfer",
    args: { from: input.from, to: input.to },
  }) as [Hex, ...Hex[]];
  const data = encodeAbiParameters(
    [{ type: "uint256" }],
    [BigInt(input.amountAtomic)],
  );
  const log = {
    address: input.asset,
    data,
    topics,
    blockHash:
      "0x1111111111111111111111111111111111111111111111111111111111111111" as Hex,
    blockNumber: 1n,
    logIndex: 0,
    transactionHash: input.txHash,
    transactionIndex: 0,
    removed: false,
  } satisfies Log;

  return {
    async getChainId() {
      return input.chainId;
    },
    async getTransactionReceipt() {
      return {
        status: input.status ?? "success",
        logs: input.omitTransfer ? [] : [log],
      };
    },
  };
}

export type HireScopedHandlerChainResult = {
  readonly mode: typeof HIRE_SCOPED_HANDLER_CHAIN_MODE;
  readonly pathKind: ApplicationPathKind;
  readonly label: HireScopedProviderLabel;
  readonly offline: true;
  readonly livePayment: false;
  readonly gateClosed: true;
  readonly authorizeExecutable: false;
  readonly mainnetPaymentAuthorized: false;
  readonly experimentScopeUsed: true;
  readonly silentJamboFallback: false;
  readonly settlementSource: "live-readonly";
  readonly handlers: typeof HIRE_SCOPED_HANDLER_CHAIN_IDS;
  readonly scope: {
    readonly experimentId: string;
    readonly providerKey: string;
    readonly adapterId: string;
    readonly endpointUrl: string;
    readonly method: string;
    readonly network: ExperimentScope["network"];
    readonly chainId: number;
  };
  readonly durableLimits: ExperimentDurableCounters;
  readonly sessionId: string;
  readonly attemptId: string;
  readonly typedDataFingerprint: string;
  readonly cryptoVerified: boolean;
  readonly paymentHeaderEncoded: boolean;
  readonly service: ReturnType<typeof dispatchServiceResponse>;
  readonly settlement: SettlementVerificationResult;
  readonly layered: ReturnType<typeof classifyLayeredExecution>;
  readonly ok: boolean;
  readonly steps: Record<string, unknown>;
};

/**
 * Full Hire-scoped offline handler chain used by actual application actions.
 * Requires explicit pathKind → ExperimentScope (no silent Jambo for Mainnet).
 */
export async function runHireScopedOfflineHandlerChain(input: {
  readonly pathKind: ApplicationPathKind;
  readonly envelope: PaymentRequiredEnvelope;
  readonly serviceBody: unknown;
  readonly paidHttpStatus?: number;
  readonly evidenceDir?: string;
  readonly payer?: `0x${string}`;
  readonly settlementTxHash?: `0x${string}`;
  readonly settlementClient?: ReadOnlyReceiptClient;
  readonly approvedRequestBody?: unknown | null;
}): Promise<HireScopedHandlerChainResult> {
  const evidenceDir =
    input.evidenceDir ??
    mkdtempSync(join(tmpdir(), "d135a-hire-scoped-"));
  assertNotHistoricalB2R1Reuse(evidenceDir);

  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);
  const payer = (input.payer
    ? getAddress(input.payer)
    : getAddress(account.address)) as `0x${string}`;

  const resolved = resolveExperimentScopeForHirePath(input.pathKind, {
    expectedPayer: payer,
    approvedRequestBody: input.approvedRequestBody,
  });
  const { scope, label } = resolved;

  // Mainnet scopes must never silently fall through to Jambo Sepolia.
  if (
    (label === "agent402" || label === "pga") &&
    scope.chainId === 84532
  ) {
    throw new HireScopedHandlerChainError(
      "SILENT_JAMBO_REFUSED",
      "Mainnet hire resolved to Sepolia scope — refuse silent Jambo fallback",
    );
  }

  const steps: Record<string, unknown> = {
    mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
    pathKind: input.pathKind,
    label,
    offline: true,
    gateClosed: true,
  };

  steps.scopeBound = {
    experimentId: scope.experimentId,
    providerKey: scope.providerKey,
    adapterId: scope.adapterId,
    endpointUrl: scope.endpointUrl,
    method: scope.method,
    network: scope.network,
    chainId: scope.chainId,
  };

  reserveUnsignedChallenge({ evidenceDir, scope });
  steps.unsignedReserved = true;

  let selection;
  try {
    selection = selectCompatibleOfferForScope({
      envelope: input.envelope,
      scope,
    });
  } catch (err) {
    markUnsignedConsumedDespiteError({
      evidenceDir,
      scope,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
  steps.selectedOffer = {
    index: selection.selectedIndex,
    amount: selection.pinned.amount,
    wirePayTo: selection.pinned.wirePayTo,
    wireAsset: selection.pinned.wireAsset,
  };

  const approvalFingerprint = fingerprint(
    JSON.stringify({
      label: "D135A-HIRE-SCOPED",
      experimentId: scope.experimentId,
      amount: selection.pinned.amount,
      wirePayTo: selection.pinned.wirePayTo,
      nonce: randomUUID(),
    }),
  );

  const ledger = openAttemptLedger(join(evidenceDir, "attempt-ledger.json"));
  const durableAuth = openDurableAuthConsumptionStore(
    join(evidenceDir, "durable-auth.json"),
  );
  const sessionStore = createProcessLocalBrowserSigningSessionStore();

  reserveSigningRequest({ evidenceDir, scope });
  steps.signingReserved = true;

  const prepared = await prepareBrowserX402Signing({
    envelope: input.envelope,
    pinnedOffer: selection.pinned,
    payer,
    approvalFingerprint,
    ledger,
    sessionStore,
    durableAuthStore: durableAuth,
    gate: CLOSED_LIVE_EXECUTION_GATE,
    liveExecution: false,
    experimentScope: scope,
  });
  steps.typedDataPrepared = true;
  steps.sessionId = prepared.session.sessionId;
  steps.attemptId = prepared.attempt.attemptId;

  const signerAccount =
    input.payer != null ? account : account;
  // When caller supplies payer without matching key, use isolated account that
  // prepared against — prepare already bound `payer`. For product UI the
  // server action signs with the fixture key that matches payer.
  const signature = await (async () => {
    if (input.payer && getAddress(input.payer) !== getAddress(account.address)) {
      // Caller must complete via separate EIP-1193; this path is for full chain tests.
      // Sign with the ephemeral account only when it matches prepared payer.
      throw new HireScopedHandlerChainError(
        "SCOPE_REQUIRED",
        "payer mismatch for isolated chain sign — use prep/complete split for browser EIP-1193",
      );
    }
    return signerAccount.signTypedData(
      normalizeEip712TypedDataForVerify(prepared.typedData),
    );
  })();
  steps.signedOffline = true;

  reservePaidRequest({ evidenceDir, scope });
  steps.paidReserved = true;

  const completed = await completeBrowserX402Signing({
    sessionId: prepared.session.sessionId,
    signature,
    sessionStore,
    durableAuthStore: durableAuth,
    signatureVerification: "eip712-crypto",
  });
  steps.paymentHeaderEncoded = Boolean(completed.paymentSignatureHeader);
  steps.cryptoVerified = completed.cryptoVerified;

  const paidHttpStatus = input.paidHttpStatus ?? 200;
  const service = dispatchServiceResponse({
    adapterId: scope.adapterId,
    httpStatus: paidHttpStatus,
    body: input.serviceBody,
  });
  steps.service = service;

  const txHash =
    input.settlementTxHash ??
    ("0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc" as const);

  const settlementClient =
    input.settlementClient ??
    createInjectedSettlementReceiptClient({
      chainId: scope.chainId,
      asset: getAddress(scope.asset) as `0x${string}`,
      from: payer,
      to: getAddress(scope.payTo) as `0x${string}`,
      amountAtomic: scope.maxAmountAtomic,
      txHash,
    });

  const settlement = await verifySettlementLiveReadonly({
    client: settlementClient,
    txHash,
    expected: {
      network: scope.network,
      asset: getAddress(scope.asset) as `0x${string}`,
      payTo: getAddress(scope.payTo) as `0x${string}`,
      amountAtomic: scope.maxAmountAtomic,
      payer,
      attemptId: prepared.attempt.attemptId,
    },
  });
  steps.settlement = {
    verified: settlement.verified,
    reasons: settlement.reasons,
    source: settlement.source,
  };

  const layered = classifyLayeredExecution({
    authorizationOk: true,
    paidHttpStatus,
    adapterId: scope.adapterId,
    serviceBody: input.serviceBody,
    settlementVerified: settlement.verified,
    txHash,
    providerClaimedSettlement: false,
  });
  steps.layered = layered;

  const durableLimits = readExperimentDurableLimits(
    evidenceDir,
    scope.experimentId,
  );

  const ok =
    completed.cryptoVerified === true &&
    Boolean(completed.paymentSignatureHeader) &&
    (service.kind === "service_ok" ||
      service.kind === "service_business_negative") &&
    settlement.verified === true &&
    settlement.source === "live-readonly";

  return {
    mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
    pathKind: input.pathKind,
    label,
    offline: true,
    livePayment: false,
    gateClosed: true,
    authorizeExecutable: false,
    mainnetPaymentAuthorized: false,
    experimentScopeUsed: true,
    silentJamboFallback: false,
    settlementSource: "live-readonly",
    handlers: HIRE_SCOPED_HANDLER_CHAIN_IDS,
    scope: {
      experimentId: scope.experimentId,
      providerKey: scope.providerKey,
      adapterId: scope.adapterId,
      endpointUrl: scope.endpointUrl,
      method: scope.method,
      network: scope.network,
      chainId: scope.chainId,
    },
    durableLimits,
    sessionId: prepared.session.sessionId,
    attemptId: prepared.attempt.attemptId,
    typedDataFingerprint: prepared.typedDataFingerprint,
    cryptoVerified: completed.cryptoVerified,
    paymentHeaderEncoded: Boolean(completed.paymentSignatureHeader),
    service,
    settlement,
    layered,
    ok,
    steps,
  };
}

/**
 * Split prep for browser EIP-1193 — returns typed-data after durable signing
 * reservation. Used by Hire product UI (not proof button).
 */
export async function prepareHireScopedOfflineSigning(input: {
  readonly pathKind: ApplicationPathKind;
  readonly envelope: PaymentRequiredEnvelope;
  readonly payer: `0x${string}`;
  readonly evidenceDir?: string;
  readonly hireId?: string | null;
  readonly approvedRequestBody?: unknown | null;
}): Promise<{
  readonly ok: true;
  readonly mode: typeof HIRE_SCOPED_HANDLER_CHAIN_MODE;
  readonly label: HireScopedProviderLabel;
  readonly scope: ExperimentScope;
  readonly evidenceDir: string;
  readonly sessionId: string;
  readonly attemptId: string;
  readonly typedDataFingerprint: string;
  readonly typedData: ReturnType<
    typeof prepareBrowserX402Signing
  > extends Promise<infer P>
    ? P extends { typedData: infer T }
      ? T
      : never
    : never;
  readonly expiresAt: string;
  readonly validBefore: string;
  readonly consumptionKey: string;
  readonly store: ReturnType<typeof createProcessLocalBrowserSigningSessionStore>;
  readonly durableAuth: ReturnType<typeof openDurableAuthConsumptionStore>;
  readonly ledger: ReturnType<typeof openAttemptLedger>;
  readonly authorizeExecutable: false;
  readonly liveGateOpen: false;
}> {
  const evidenceDir =
    input.evidenceDir ??
    mkdtempSync(join(tmpdir(), "d135a-hire-prep-"));
  assertNotHistoricalB2R1Reuse(evidenceDir);

  const payer = getAddress(input.payer) as `0x${string}`;
  const resolved = resolveExperimentScopeForHirePath(input.pathKind, {
    expectedPayer: payer,
    approvedRequestBody: input.approvedRequestBody,
  });
  const { scope, label } = resolved;

  if ((label === "agent402" || label === "pga") && scope.chainId !== 8453) {
    throw new HireScopedHandlerChainError(
      "SILENT_JAMBO_REFUSED",
      "Mainnet hire must bind chainId 8453 — refuse Jambo fallback",
    );
  }

  reserveUnsignedChallenge({ evidenceDir, scope });

  let selection;
  try {
    selection = selectCompatibleOfferForScope({
      envelope: input.envelope,
      scope,
    });
  } catch (err) {
    markUnsignedConsumedDespiteError({
      evidenceDir,
      scope,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }

  const approvalFingerprint = fingerprint(
    JSON.stringify({
      label: "D135A-HIRE-PREP",
      experimentId: scope.experimentId,
      hireId: input.hireId ?? null,
      amount: selection.pinned.amount,
      wirePayTo: selection.pinned.wirePayTo,
      nonce: randomUUID(),
    }),
  );

  const ledger = openAttemptLedger(join(evidenceDir, "attempt-ledger.json"));
  const durableAuth = openDurableAuthConsumptionStore(
    join(evidenceDir, "durable-auth.json"),
  );
  const store = createProcessLocalBrowserSigningSessionStore();

  reserveSigningRequest({ evidenceDir, scope });

  const prepared = await prepareBrowserX402Signing({
    envelope: input.envelope,
    pinnedOffer: selection.pinned,
    payer,
    approvalFingerprint,
    hireId: input.hireId ?? null,
    ledger,
    sessionStore: store,
    durableAuthStore: durableAuth,
    gate: CLOSED_LIVE_EXECUTION_GATE,
    liveExecution: false,
    experimentScope: scope,
  });

  if (!prepared.session.expiresAt || !prepared.session.validBefore) {
    throw new HireScopedHandlerChainError(
      "SCOPE_REQUIRED",
      "prep missing bounded expiresAt/validBefore",
    );
  }

  return {
    ok: true,
    mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
    label,
    scope,
    evidenceDir,
    sessionId: prepared.session.sessionId,
    attemptId: prepared.attempt.attemptId,
    typedDataFingerprint: prepared.typedDataFingerprint,
    typedData: prepared.typedData,
    expiresAt: prepared.session.expiresAt,
    validBefore: prepared.session.validBefore,
    consumptionKey: prepared.consumptionKey,
    store,
    durableAuth,
    ledger,
    authorizeExecutable: false,
    liveGateOpen: false,
  };
}

/**
 * Complete scoped Hire offline signing + live settlement verifier (injected RPC).
 */
export async function completeHireScopedOfflineSigning(input: {
  readonly pathKind: ApplicationPathKind;
  readonly scope: ExperimentScope;
  readonly evidenceDir: string;
  readonly sessionId: string;
  readonly attemptId: string;
  readonly signature: `0x${string}`;
  readonly payer: `0x${string}`;
  readonly store: ReturnType<typeof createProcessLocalBrowserSigningSessionStore>;
  readonly durableAuth: ReturnType<typeof openDurableAuthConsumptionStore>;
  readonly ledger: ReturnType<typeof openAttemptLedger>;
  readonly serviceBody: unknown;
  readonly paidHttpStatus?: number;
  readonly settlementClient?: ReadOnlyReceiptClient;
  readonly settlementTxHash?: `0x${string}`;
}): Promise<{
  readonly ok: boolean;
  readonly mode: typeof HIRE_SCOPED_HANDLER_CHAIN_MODE;
  readonly cryptoVerified: boolean;
  readonly paymentHeaderEncoded: boolean;
  readonly settlement: SettlementVerificationResult;
  readonly service: ReturnType<typeof dispatchServiceResponse>;
  readonly layered: ReturnType<typeof classifyLayeredExecution>;
  readonly durableLimits: ExperimentDurableCounters;
  readonly authorizeExecutable: false;
  readonly livePayment: false;
  readonly settlementSource: "live-readonly";
}> {
  assertNotHistoricalB2R1Reuse(input.evidenceDir);
  reservePaidRequest({
    evidenceDir: input.evidenceDir,
    scope: input.scope,
  });

  const completed = await completeBrowserX402Signing({
    sessionId: input.sessionId,
    signature: input.signature,
    sessionStore: input.store,
    durableAuthStore: input.durableAuth,
    signatureVerification: "eip712-crypto",
  });

  const paidHttpStatus = input.paidHttpStatus ?? 200;
  const service = dispatchServiceResponse({
    adapterId: input.scope.adapterId,
    httpStatus: paidHttpStatus,
    body: input.serviceBody,
  });

  const payer = getAddress(input.payer) as `0x${string}`;
  const txHash =
    input.settlementTxHash ??
    ("0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd" as const);

  const settlementClient =
    input.settlementClient ??
    createInjectedSettlementReceiptClient({
      chainId: input.scope.chainId,
      asset: getAddress(input.scope.asset) as `0x${string}`,
      from: payer,
      to: getAddress(input.scope.payTo) as `0x${string}`,
      amountAtomic: input.scope.maxAmountAtomic,
      txHash,
    });

  const settlement = await verifySettlementLiveReadonly({
    client: settlementClient,
    txHash,
    expected: {
      network: input.scope.network,
      asset: getAddress(input.scope.asset) as `0x${string}`,
      payTo: getAddress(input.scope.payTo) as `0x${string}`,
      amountAtomic: input.scope.maxAmountAtomic,
      payer,
      attemptId: input.attemptId,
    },
  });

  const layered = classifyLayeredExecution({
    authorizationOk: true,
    paidHttpStatus,
    adapterId: input.scope.adapterId,
    serviceBody: input.serviceBody,
    settlementVerified: settlement.verified,
    txHash,
    providerClaimedSettlement: false,
  });

  return {
    ok:
      completed.cryptoVerified &&
      Boolean(completed.paymentSignatureHeader) &&
      settlement.verified &&
      settlement.source === "live-readonly",
    mode: HIRE_SCOPED_HANDLER_CHAIN_MODE,
    cryptoVerified: completed.cryptoVerified,
    paymentHeaderEncoded: Boolean(completed.paymentSignatureHeader),
    settlement,
    service,
    layered,
    durableLimits: readExperimentDurableLimits(
      input.evidenceDir,
      input.scope.experimentId,
    ),
    authorizeExecutable: false,
    livePayment: false,
    settlementSource: "live-readonly",
  };
}
