/**
 * SYS84 trade-signal adapter (D17.2-C).
 *
 * Authoritative invoke from unpaid 402 bazaar: POST JSON { symbol, chain }.
 * Catalog previously labelled GET — corrected to POST on integration.
 * Result is a signal attribution only — AgentHire does not trade.
 * executionMode: offlineFixtureOnly.
 */

import { createHash } from "node:crypto";
import { err, ok } from "./validation.ts";
import type {
  CapabilityAdapter,
  InvocationDescription,
  ValidationResult,
} from "./types.ts";

export const SYS84_SIGNAL_TASK_TYPE = "trade-signal" as const;
export const SYS84_SIGNAL_TASK_VERSION = "1.0" as const;
export const SYS84_SIGNAL_TASK_ID = "trade-signal@1.0" as const;
export const SYS84_SIGNAL_ADAPTER_ID = "adapter:sys84-trade-signal@1.0" as const;
export const SYS84_SIGNAL_CAPABILITY_ID = "cap:sys84-trade-signal@1.0" as const;
export const SYS84_SIGNAL_PROVIDER_KEY = "eip155:8453/sys84/44928" as const;
export const SYS84_SIGNAL_SERVICE_KEY = "service:sys84:trade-signal" as const;
export const SYS84_SIGNAL_PROVIDER_AGENT_ID = "44928" as const;
export const SYS84_SIGNAL_REGISTRATION_NETWORK = "eip155:8453" as const;
export const SYS84_SIGNAL_METHOD = "POST" as const;
export const SYS84_SIGNAL_ENDPOINT_URL =
  "https://api.sys84.org/trade-signal" as const;
export const SYS84_SIGNAL_OPERATION_ID = "tradeSignal" as const;

export type Sys84TradeSignalInput = {
  readonly symbol: string;
  readonly chain: string;
};

export type Sys84TradeSignalOutput = {
  readonly action: string;
  readonly confidence: number;
  readonly entry: number;
  readonly tp: number;
  readonly sl: number;
  readonly fixtureLabel: "OFFLINE_FIXTURE_NOT_LIVE_PROVIDER_RESPONSE";
  readonly attribution: string;
  readonly disclaimer: string;
};

export type ConstructedSys84TradeSignalRequest = {
  readonly method: typeof SYS84_SIGNAL_METHOD;
  readonly endpointUrl: typeof SYS84_SIGNAL_ENDPOINT_URL;
  readonly path: "/trade-signal";
  readonly operationId: typeof SYS84_SIGNAL_OPERATION_ID;
  readonly body: Sys84TradeSignalInput;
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

export function validateSys84TradeSignalInput(
  input: unknown,
): ValidationResult<Sys84TradeSignalInput> {
  if (!isPlainObject(input)) {
    return err("invalidType", "input must be an object");
  }
  if (typeof input.symbol !== "string" || !input.symbol.trim()) {
    return err("invalidSymbol", "symbol is required");
  }
  if (typeof input.chain !== "string" || !input.chain.trim()) {
    return err("invalidChain", "chain is required (e.g. base)");
  }
  const chain = input.chain.trim().toLowerCase();
  if (!(chain === "base" || chain === "eip155:8453" || chain === "8453")) {
    return err(
      "unsupportedChain",
      `SYS84 trade-signal integration supports Base only; got "${input.chain}"`,
    );
  }
  const symbol = input.symbol.trim().toUpperCase();
  if (!/^[A-Z0-9.$_-]{1,32}$/.test(symbol)) {
    return err("invalidSymbol", "symbol format rejected");
  }
  return ok({ symbol, chain: "base" });
}

export function constructSys84TradeSignalRequest(
  input: Sys84TradeSignalInput,
): ConstructedSys84TradeSignalRequest {
  const body = { symbol: input.symbol, chain: input.chain };
  const requestDigest = createHash("sha256")
    .update(
      JSON.stringify({
        method: SYS84_SIGNAL_METHOD,
        url: SYS84_SIGNAL_ENDPOINT_URL,
        body,
      }),
    )
    .digest("hex");
  return {
    method: SYS84_SIGNAL_METHOD,
    endpointUrl: SYS84_SIGNAL_ENDPOINT_URL,
    path: "/trade-signal",
    operationId: SYS84_SIGNAL_OPERATION_ID,
    body,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    requestDigest,
    notes: [
      "Invoke contract from unpaid 402 bazaar.input (POST JSON)",
      "No PAYMENT-SIGNATURE; offline fixture / unpaid quote only",
      "Signal attribution only — AgentHire does not place trades",
    ],
  };
}

export function describeSys84TradeSignalInvocation(
  input: Sys84TradeSignalInput,
): InvocationDescription {
  const constructed = constructSys84TradeSignalRequest(input);
  return {
    taskType: SYS84_SIGNAL_TASK_TYPE,
    taskVersion: SYS84_SIGNAL_TASK_VERSION,
    capabilityId: SYS84_SIGNAL_CAPABILITY_ID,
    method: constructed.method,
    url: constructed.endpointUrl,
    interfaceDocumented: true,
    notes: constructed.notes,
  };
}

export function validateSys84TradeSignalOutput(
  output: unknown,
): ValidationResult<Sys84TradeSignalOutput> {
  if (!isPlainObject(output)) {
    return err("invalidType", "output must be an object");
  }
  if (typeof output.action !== "string") {
    return err("invalidAction", "output.action must be a string");
  }
  for (const field of ["confidence", "entry", "tp", "sl"] as const) {
    if (typeof output[field] !== "number") {
      return err("invalidNumber", `output.${field} must be a number`);
    }
  }
  return ok({
    action: output.action,
    confidence: output.confidence as number,
    entry: output.entry as number,
    tp: output.tp as number,
    sl: output.sl as number,
    fixtureLabel: "OFFLINE_FIXTURE_NOT_LIVE_PROVIDER_RESPONSE",
    attribution: "SYS84 trade-signal (attributed service result)",
    disclaimer:
      typeof output.disclaimer === "string"
        ? output.disclaimer
        : "Signal only — not trade execution; not investment advice",
  });
}

export function buildOfflineSys84TradeSignalFixtureResponse(args: {
  readonly symbol: string;
}): Sys84TradeSignalOutput {
  return {
    action: "HOLD",
    confidence: 0,
    entry: 0,
    tp: 0,
    sl: 0,
    fixtureLabel: "OFFLINE_FIXTURE_NOT_LIVE_PROVIDER_RESPONSE",
    attribution: `SYS84 trade-signal fixture for ${args.symbol}`,
    disclaimer:
      "OFFLINE FIXTURE — NOT A LIVE PROVIDER RESPONSE. Signal only — AgentHire does not trade.",
  };
}

export const sys84TradeSignalAdapter: CapabilityAdapter<
  Sys84TradeSignalInput,
  Sys84TradeSignalOutput
> = {
  meta: {
    adapterId: SYS84_SIGNAL_ADAPTER_ID,
    capabilityId: SYS84_SIGNAL_CAPABILITY_ID,
    taskType: SYS84_SIGNAL_TASK_TYPE,
    taskVersion: SYS84_SIGNAL_TASK_VERSION,
    executionMode: "offlineFixtureOnly",
  },
  advertisement: {
    capabilityId: SYS84_SIGNAL_CAPABILITY_ID,
    providerKey: SYS84_SIGNAL_PROVIDER_KEY,
    serviceKey: SYS84_SIGNAL_SERVICE_KEY,
    advertised: true,
    discoveryEvidenceId: "d91b-probe-sys84-trade",
  },
  interfaceDocumentation: {
    interfaceDocumented: true,
    method: SYS84_SIGNAL_METHOD,
    url: SYS84_SIGNAL_ENDPOINT_URL,
    requestSchema: "body { symbol: string, chain: 'base' }",
    responseSchema: "{ action, confidence, entry, tp, sl }",
    note:
      "SYS84 trade-signal — offline fixture (POST per bazaar). D17.3: live unpaid POST returns HTTP 405; unpaid GET returns 402. Live-capable prep blocked until invoke method is reconciled.",
  },
  executionAuthorization: {
    approvedForNetworkExecution: false,
    reason:
      "D17.3 offlineFixtureOnly — live POST invoke blocked (HTTP 405); unpaid GET is observational only",
  },
  validateInput: validateSys84TradeSignalInput,
  describeInvocation: describeSys84TradeSignalInvocation,
  validateOutput: validateSys84TradeSignalOutput,
};
