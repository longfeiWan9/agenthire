/**
 * Agent402 json-validation@1.0 capability adapter (D9.4-B).
 *
 * Documented operation: POST https://agent402.tools/api/json-validate
 * Body: { data: any, schema: object } Content-Type: application/json
 * Success response: { valid: boolean, errors: array }
 *
 * valid=false is a successful service-level validation result, not a
 * transport/payment/invocation failure.
 *
 * executionMode: offlineFixtureOnly — registration ≠ live payment.
 */

import { createHash } from "node:crypto";
import { err, ok } from "./validation.ts";
import type {
  CapabilityAdapter,
  InvocationDescription,
  ValidationResult,
} from "./types.ts";

export const JSON_VALIDATION_TASK_TYPE = "json-validation" as const;
export const JSON_VALIDATION_TASK_VERSION = "1.0" as const;
export const JSON_VALIDATION_TASK_ID = "json-validation@1.0" as const;
export const JSON_VALIDATION_ADAPTER_ID =
  "adapter:agent402-json-validation@1.0" as const;
export const JSON_VALIDATION_CAPABILITY_ID =
  "cap:agent402-json-validation@1.0" as const;
export const JSON_VALIDATION_PROVIDER_KEY =
  "eip155:8453/agent402/94639" as const;
export const JSON_VALIDATION_SERVICE_KEY =
  "service:agent402:json-validate" as const;
export const JSON_VALIDATION_PROVIDER_AGENT_ID = "94639" as const;
export const JSON_VALIDATION_REGISTRATION_NETWORK = "eip155:8453" as const;
export const JSON_VALIDATION_METHOD = "POST" as const;
export const JSON_VALIDATION_ENDPOINT_URL =
  "https://agent402.tools/api/json-validate" as const;
export const JSON_VALIDATION_CONTENT_TYPE = "application/json" as const;

/** Prefer historical / policy Base Mainnet exact USDC offer among alternatives. */
export const JSON_VALIDATION_PREFERRED_PAYMENT_NETWORK =
  "eip155:8453" as const;

export type JsonValidationInput = {
  readonly data: unknown;
  readonly schema: Record<string, unknown>;
};

export type JsonValidationOutput = {
  readonly valid: boolean;
  readonly errors: readonly unknown[];
};

/**
 * Distinguishes service business outcome from transport failure.
 * Never treat valid=false as invocation failure.
 */
export type JsonValidationServiceResult =
  | {
      readonly kind: "serviceResult";
      readonly valid: boolean;
      readonly errors: readonly unknown[];
      readonly note: string;
    }
  | {
      readonly kind: "invocationFailure";
      readonly reason: string;
      readonly note: string;
    };

export type ConstructedJsonValidationRequest = {
  readonly method: typeof JSON_VALIDATION_METHOD;
  readonly endpointUrl: typeof JSON_VALIDATION_ENDPOINT_URL;
  readonly contentType: typeof JSON_VALIDATION_CONTENT_TYPE;
  readonly body: JsonValidationInput;
  readonly headers: {
    readonly Accept: "application/json";
    readonly "Content-Type": typeof JSON_VALIDATION_CONTENT_TYPE;
  };
  readonly requestDigest: string;
  readonly notes: readonly string[];
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateJsonValidationInput(
  input: unknown,
): ValidationResult<JsonValidationInput> {
  if (!isPlainObject(input)) {
    return err("invalidType", "input must be an object");
  }
  if (!("data" in input)) {
    return err("missingData", "documented body requires data");
  }
  if (!("schema" in input)) {
    return err("missingSchema", "documented body requires schema");
  }
  if (!isPlainObject(input.schema)) {
    return err(
      "invalidSchema",
      "schema must be a JSON object (documented draft-07 subset)",
    );
  }
  // Reject obvious credential-shaped payloads in stringified body.
  const serialized = JSON.stringify(input);
  if (serialized.length > 65_536) {
    return err("payloadTooLarge", "request body exceeds 65536 bytes");
  }
  if (
    /\b(private[_-]?key|seed phr|mnemonic|AGENTHIRE_OPERATOR_PRIVATE_KEY)\b/i.test(
      serialized,
    )
  ) {
    return err(
      "credentialRejected",
      "json-validation input must not contain credential material",
    );
  }
  return ok({
    data: input.data,
    schema: input.schema,
  });
}

export function constructJsonValidationRequest(
  input: JsonValidationInput,
): ConstructedJsonValidationRequest {
  const requestDigest = createHash("sha256")
    .update(
      JSON.stringify({
        method: JSON_VALIDATION_METHOD,
        url: JSON_VALIDATION_ENDPOINT_URL,
        body: input,
      }),
    )
    .digest("hex");
  return {
    method: JSON_VALIDATION_METHOD,
    endpointUrl: JSON_VALIDATION_ENDPOINT_URL,
    contentType: JSON_VALIDATION_CONTENT_TYPE,
    body: input,
    headers: {
      Accept: "application/json",
      "Content-Type": JSON_VALIDATION_CONTENT_TYPE,
    },
    requestDigest,
    notes: [
      "Documented Agent402 POST /api/json-validate",
      "Content-Type application/json; body { data, schema }",
      "No PAYMENT-SIGNATURE attached; unpaid quotation path only",
      "Do not select PoW or non-Base exact offers for hire preparation",
    ],
  };
}

export function describeJsonValidationInvocation(
  input: JsonValidationInput,
): InvocationDescription {
  const constructed = constructJsonValidationRequest(input);
  return {
    taskType: JSON_VALIDATION_TASK_TYPE,
    taskVersion: JSON_VALIDATION_TASK_VERSION,
    capabilityId: JSON_VALIDATION_CAPABILITY_ID,
    method: constructed.method,
    url: constructed.endpointUrl,
    interfaceDocumented: true,
    notes: constructed.notes,
  };
}

export function validateJsonValidationOutput(
  output: unknown,
): ValidationResult<JsonValidationOutput> {
  if (!isPlainObject(output)) {
    return err("invalidType", "output must be an object");
  }
  if (typeof output.valid !== "boolean") {
    return err("invalidValid", "output.valid must be a boolean");
  }
  if (!Array.isArray(output.errors)) {
    return err("invalidErrors", "output.errors must be an array");
  }
  return ok({
    valid: output.valid,
    errors: output.errors,
  });
}

/**
 * Classify a parsed successful HTTP body as service result.
 * Use separately from HTTP/transport errors.
 */
export function classifyJsonValidationServiceResult(
  output: unknown,
): JsonValidationServiceResult {
  const validated = validateJsonValidationOutput(output);
  if (!validated.ok) {
    return {
      kind: "invocationFailure",
      reason: validated.code,
      note: `Response failed documented envelope validation: ${validated.message}`,
    };
  }
  return {
    kind: "serviceResult",
    valid: validated.value.valid,
    errors: validated.value.errors,
    note: validated.value.valid
      ? "Instance satisfies schema (service-level success)"
      : "Instance does not satisfy schema — service-level validation result, not transport/payment failure",
  };
}

export const DEMO_JSON_VALIDATION_INPUT: JsonValidationInput = {
  data: { name: "Alice", age: 30 },
  schema: {
    type: "object",
    required: ["name"],
    properties: {
      name: { type: "string" },
      age: { type: "integer", minimum: 0 },
    },
  },
};

export const DEMO_JSON_VALIDATION_INVALID_INSTANCE: JsonValidationInput = {
  data: { name: 123 },
  schema: {
    type: "object",
    required: ["name"],
    properties: {
      name: { type: "string" },
    },
  },
};

export function buildOfflineJsonValidationFixtureResponse(args: {
  readonly valid: boolean;
  readonly errors?: readonly unknown[];
}): JsonValidationOutput {
  return {
    valid: args.valid,
    errors: args.errors ?? (args.valid ? [] : [{ message: "schema mismatch" }]),
  };
}

export const agent402JsonValidationAdapter: CapabilityAdapter<
  JsonValidationInput,
  JsonValidationOutput
> = {
  meta: {
    adapterId: JSON_VALIDATION_ADAPTER_ID,
    capabilityId: JSON_VALIDATION_CAPABILITY_ID,
    taskType: JSON_VALIDATION_TASK_TYPE,
    taskVersion: JSON_VALIDATION_TASK_VERSION,
    executionMode: "offlineFixtureOnly",
  },
  advertisement: {
    capabilityId: JSON_VALIDATION_CAPABILITY_ID,
    providerKey: JSON_VALIDATION_PROVIDER_KEY,
    serviceKey: JSON_VALIDATION_SERVICE_KEY,
    advertised: true,
    discoveryEvidenceId: "d92b-agent402-jsonvalidate",
  },
  interfaceDocumentation: {
    interfaceDocumented: true,
    method: JSON_VALIDATION_METHOD,
    url: JSON_VALIDATION_ENDPOINT_URL,
    requestSchema: "body { data: any, schema: object }",
    responseSchema: "{ valid: boolean, errors: array }",
    note: "Agent402 JSON Schema validate — unrelated to wallet analytics",
  },
  executionAuthorization: {
    approvedForNetworkExecution: false,
    reason:
      "D9.4-B offlineFixtureOnly / NO_LIVE_PAYMENT — hire preparation only",
  },
  validateInput: validateJsonValidationInput,
  describeInvocation: describeJsonValidationInvocation,
  validateOutput: validateJsonValidationOutput,
};
