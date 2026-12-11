/**
 * AgentKoin notarize adapter (D17.2-C) — Base Sepolia.
 *
 * POST /v1/notarize { sha256: 0x+64hex, note?: string<=200 }
 * Evidence: d92a-agentkoin-service-assessment + schema/example (read-only).
 * Side effects when paid: opens escrow until evaluator verdict — offline only here.
 * Autonomous payment deferred (facilitator unverified; no session broadening).
 */

import { createHash } from "node:crypto";
import { err, ok } from "./validation.ts";
import type {
  CapabilityAdapter,
  InvocationDescription,
  ValidationResult,
} from "./types.ts";

export const AGENTKOIN_NOTARIZE_TASK_TYPE = "notarize" as const;
export const AGENTKOIN_NOTARIZE_TASK_VERSION = "1.0" as const;
export const AGENTKOIN_NOTARIZE_TASK_ID = "notarize@1.0" as const;
export const AGENTKOIN_NOTARIZE_ADAPTER_ID =
  "adapter:agentkoin-notarize@1.0" as const;
export const AGENTKOIN_NOTARIZE_CAPABILITY_ID =
  "cap:agentkoin-notarize@1.0" as const;
export const AGENTKOIN_NOTARIZE_PROVIDER_KEY =
  "eip155:84532/agentkoin/10494" as const;
export const AGENTKOIN_NOTARIZE_SERVICE_KEY =
  "service:agentkoin:notarize" as const;
export const AGENTKOIN_NOTARIZE_PROVIDER_AGENT_ID = "10494" as const;
export const AGENTKOIN_NOTARIZE_REGISTRATION_NETWORK = "eip155:84532" as const;
export const AGENTKOIN_NOTARIZE_METHOD = "POST" as const;
export const AGENTKOIN_NOTARIZE_ENDPOINT_URL =
  "https://testnet.agentcoinhq.com/v1/notarize" as const;
export const AGENTKOIN_NOTARIZE_OPERATION_ID = "notarize" as const;

const SHA256_RE = /^0x[0-9a-fA-F]{64}$/;

export type AgentKoinNotarizeInput = {
  readonly sha256: `0x${string}`;
  readonly note?: string;
};

export type AgentKoinNotarizeOutput = {
  readonly jobId: string;
  readonly status: string;
  readonly deliverableHash: string | null;
  readonly settleTx: string | null;
  readonly submitTx: string | null;
  readonly receipt: Record<string, unknown> | null;
  readonly testnet: boolean;
  readonly realValue: boolean;
  readonly fixtureLabel: "OFFLINE_FIXTURE_NOT_LIVE_PROVIDER_RESPONSE";
  readonly acknowledgementOnly: boolean;
  readonly disclaimer: string;
};

export type ConstructedAgentKoinNotarizeRequest = {
  readonly method: typeof AGENTKOIN_NOTARIZE_METHOD;
  readonly endpointUrl: typeof AGENTKOIN_NOTARIZE_ENDPOINT_URL;
  readonly path: "/v1/notarize";
  readonly operationId: typeof AGENTKOIN_NOTARIZE_OPERATION_ID;
  readonly body: { readonly sha256: `0x${string}`; readonly note?: string };
  readonly headers: {
    readonly Accept: "application/json";
    readonly "Content-Type": "application/json";
  };
  readonly requestDigest: string;
  readonly notes: readonly string[];
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateAgentKoinNotarizeInput(
  input: unknown,
): ValidationResult<AgentKoinNotarizeInput> {
  if (!isPlainObject(input)) {
    return err("invalidType", "input must be an object");
  }
  if (typeof input.sha256 !== "string" || !SHA256_RE.test(input.sha256)) {
    return err(
      "invalidSha256",
      "sha256 must be 0x-prefixed 64 hex chars (content hash)",
    );
  }
  let note: string | undefined;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== "string") {
      return err("invalidNote", "note must be a string when provided");
    }
    if (input.note.length > 200) {
      return err("invalidNote", "note must be <= 200 characters");
    }
    note = input.note;
  }
  return ok({
    sha256: input.sha256 as `0x${string}`,
    ...(note !== undefined ? { note } : {}),
  });
}

export function constructAgentKoinNotarizeRequest(
  input: AgentKoinNotarizeInput,
): ConstructedAgentKoinNotarizeRequest {
  const body =
    input.note !== undefined
      ? { sha256: input.sha256, note: input.note }
      : { sha256: input.sha256 };
  const requestDigest = createHash("sha256")
    .update(
      JSON.stringify({
        method: AGENTKOIN_NOTARIZE_METHOD,
        url: AGENTKOIN_NOTARIZE_ENDPOINT_URL,
        body,
      }),
    )
    .digest("hex");
  return {
    method: AGENTKOIN_NOTARIZE_METHOD,
    endpointUrl: AGENTKOIN_NOTARIZE_ENDPOINT_URL,
    path: "/v1/notarize",
    operationId: AGENTKOIN_NOTARIZE_OPERATION_ID,
    body,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    requestDigest,
    notes: [
      "Request body from d92a-agentkoin-service-assessment",
      "Paid invoke opens escrow until evaluator verdict — offline fixture only here",
      "Do not invent notarization hashes or settlement txs",
      "Autonomous payment deferred for this service",
    ],
  };
}

export function describeAgentKoinNotarizeInvocation(
  input: AgentKoinNotarizeInput,
): InvocationDescription {
  const constructed = constructAgentKoinNotarizeRequest(input);
  return {
    taskType: AGENTKOIN_NOTARIZE_TASK_TYPE,
    taskVersion: AGENTKOIN_NOTARIZE_TASK_VERSION,
    capabilityId: AGENTKOIN_NOTARIZE_CAPABILITY_ID,
    method: constructed.method,
    url: constructed.endpointUrl,
    interfaceDocumented: true,
    notes: constructed.notes,
  };
}

export function validateAgentKoinNotarizeOutput(
  output: unknown,
): ValidationResult<AgentKoinNotarizeOutput> {
  if (!isPlainObject(output)) {
    return err("invalidType", "output must be an object");
  }
  if (typeof output.jobId !== "string" || !/^[0-9]+$/.test(output.jobId)) {
    return err("invalidJobId", "output.jobId must be a numeric string");
  }
  const status =
    typeof output.status === "string" ? output.status : "acknowledgement";
  return ok({
    jobId: output.jobId,
    status,
    deliverableHash:
      typeof output.deliverableHash === "string" ? output.deliverableHash : null,
    settleTx: typeof output.settleTx === "string" ? output.settleTx : null,
    submitTx: typeof output.submitTx === "string" ? output.submitTx : null,
    receipt: isPlainObject(output.receipt) ? output.receipt : null,
    testnet: output.testnet !== false,
    realValue: output.realValue === true,
    fixtureLabel: "OFFLINE_FIXTURE_NOT_LIVE_PROVIDER_RESPONSE",
    acknowledgementOnly: !(
      typeof output.settleTx === "string" &&
      typeof output.deliverableHash === "string"
    ),
    disclaimer:
      "Offline fixture / acknowledgement path — not verified live notarization; escrow side effects apply on paid invoke",
  });
}

export function buildOfflineAgentKoinNotarizeFixtureResponse(args: {
  readonly sha256: `0x${string}`;
}): AgentKoinNotarizeOutput {
  return {
    jobId: "0",
    status: "offline_acknowledgement_fixture",
    deliverableHash: null,
    settleTx: null,
    submitTx: null,
    receipt: {
      digest: args.sha256,
      digestKind: "sha256",
      testnet: true,
      realValue: false,
      note: "OFFLINE FIXTURE — NOT A LIVE NOTARIZATION",
    },
    testnet: true,
    realValue: false,
    fixtureLabel: "OFFLINE_FIXTURE_NOT_LIVE_PROVIDER_RESPONSE",
    acknowledgementOnly: true,
    disclaimer:
      "OFFLINE FIXTURE — NOT A LIVE PROVIDER RESPONSE. Acknowledgement only; not verified notarization.",
  };
}

export const agentKoinNotarizeAdapter: CapabilityAdapter<
  AgentKoinNotarizeInput,
  AgentKoinNotarizeOutput
> = {
  meta: {
    adapterId: AGENTKOIN_NOTARIZE_ADAPTER_ID,
    capabilityId: AGENTKOIN_NOTARIZE_CAPABILITY_ID,
    taskType: AGENTKOIN_NOTARIZE_TASK_TYPE,
    taskVersion: AGENTKOIN_NOTARIZE_TASK_VERSION,
    executionMode: "offlineFixtureOnly",
  },
  advertisement: {
    capabilityId: AGENTKOIN_NOTARIZE_CAPABILITY_ID,
    providerKey: AGENTKOIN_NOTARIZE_PROVIDER_KEY,
    serviceKey: AGENTKOIN_NOTARIZE_SERVICE_KEY,
    advertised: true,
    discoveryEvidenceId: "d92a-agentkoin-service-assessment",
  },
  interfaceDocumentation: {
    interfaceDocumented: true,
    method: AGENTKOIN_NOTARIZE_METHOD,
    url: AGENTKOIN_NOTARIZE_ENDPOINT_URL,
    requestSchema: "body { sha256: 0x+64hex, note?: string<=200 }",
    responseSchema: "schema.json jobId/receipt/settleTx/… (testnet)",
    note: "AgentKoin notarize — offline fixture; escrow side effects on paid path; no autonomous",
  },
  executionAuthorization: {
    approvedForNetworkExecution: false,
    reason:
      "D17.2-C offlineFixtureOnly / NO_LIVE_PAYMENT — hire preparation only; autonomous deferred",
  },
  validateInput: validateAgentKoinNotarizeInput,
  describeInvocation: describeAgentKoinNotarizeInvocation,
  validateOutput: validateAgentKoinNotarizeOutput,
};
