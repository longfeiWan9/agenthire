/**
 * D18.4-B — Browser-safe direct-hire form helpers (no node:fs).
 */

import {
  buildQuickNodeJsonRpcBody,
  getCuratedDemoService,
} from "../demo/curated-demo-services.ts";
import type { ConversationalDemoIntent } from "../demo/conversational-demo-intents.ts";
import type { HireServiceKind, ValidatedHireContext } from "./hire-context.ts";

export type DirectHireField =
  | {
      readonly id: string;
      readonly label: string;
      readonly kind: "json";
      readonly required: boolean;
      readonly hint: string;
      readonly placeholder: string;
    }
  | {
      readonly id: string;
      readonly label: string;
      readonly kind: "text";
      readonly required: boolean;
      readonly hint: string;
      readonly placeholder: string;
    }
  | {
      readonly id: string;
      readonly label: string;
      readonly kind: "select";
      readonly required: boolean;
      readonly hint: string;
      readonly options: readonly { readonly value: string; readonly label: string }[];
    };

export type DirectHireFormSpec = {
  readonly context: ValidatedHireContext;
  readonly fields: readonly DirectHireField[];
  readonly allowInvalidJsonPayload: boolean;
  readonly reviewLabel: string;
  readonly notes: readonly string[];
};

export function directHireFormSpecFor(
  context: ValidatedHireContext,
): DirectHireFormSpec {
  switch (context.hireServiceKind) {
    case "json-validation":
      return {
        context,
        allowInvalidJsonPayload: true,
        reviewLabel: "Review Hire",
        notes: [
          "The service validates JSON. Intentionally invalid JSON instances are allowed as the data payload.",
          "The transport envelope still requires both data and a JSON object schema.",
        ],
        fields: [
          {
            id: "data",
            label: "JSON data",
            kind: "json",
            required: true,
            hint: "JSON value to validate. Invalid instances are accepted as input — the service reports validity.",
            placeholder: '{ "name": "Alice" }',
          },
          {
            id: "schema",
            label: "JSON schema",
            kind: "json",
            required: true,
            hint: "Must be a JSON object (the schema document).",
            placeholder:
              '{ "type": "object", "properties": { "name": { "type": "string" } } }',
          },
        ],
      };
    case "token-security-scan":
      return {
        context,
        allowInvalidJsonPayload: false,
        reviewLabel: "Review Hire",
        notes: [
          "Paid execution stays unavailable for Quick Intel in this session.",
        ],
        fields: [
          {
            id: "address",
            label: "Token address",
            kind: "text",
            required: true,
            hint: "EVM contract address (0x…).",
            placeholder: "0x…",
          },
          {
            id: "chain",
            label: "Chain",
            kind: "select",
            required: true,
            hint: "Chain for the scan.",
            options: [
              { value: "base", label: "Base" },
              { value: "ethereum", label: "Ethereum" },
            ],
          },
        ],
      };
    case "wallet-facts":
      return {
        context,
        allowInvalidJsonPayload: false,
        reviewLabel: "Review Hire",
        notes: ["Live payment stays unavailable for PGA in this session."],
        fields: [
          {
            id: "address",
            label: "Wallet address",
            kind: "text",
            required: true,
            hint: "EVM address to inspect.",
            placeholder: "0x…",
          },
        ],
      };
    case "trade-signal":
      return {
        context,
        allowInvalidJsonPayload: false,
        reviewLabel: "Review Hire",
        notes: ["Live payment stays unavailable for SYS84 in this session."],
        fields: [
          {
            id: "symbol",
            label: "Symbol",
            kind: "text",
            required: true,
            hint: "Trading pair or symbol.",
            placeholder: "ETH",
          },
          {
            id: "chain",
            label: "Chain",
            kind: "text",
            required: true,
            hint: "Chain identifier expected by the adapter.",
            placeholder: "base",
          },
        ],
      };
    case "notarize":
      return {
        context,
        allowInvalidJsonPayload: false,
        reviewLabel: "Review Hire",
        notes: [
          "Live payment stays unavailable for AgentKoin in this session.",
        ],
        fields: [
          {
            id: "sha256",
            label: "SHA-256 digest",
            kind: "text",
            required: true,
            hint: "64-character hex digest.",
            placeholder: "abcd…",
          },
        ],
      };
    case "quicknode-block-number":
      return {
        context,
        allowInvalidJsonPayload: false,
        reviewLabel: "Review Hire",
        notes: [
          "No JSON-RPC params required. Bound to eth_blockNumber only.",
          "Live paid execution remains gated (D18.4-C).",
        ],
        fields: [],
      };
    case "protocol-demo":
    case "jambo-historical":
      return {
        context,
        allowInvalidJsonPayload: false,
        reviewLabel: "Review Hire",
        notes: ["Hiring unavailable through AgentHire for this agent."],
        fields: [],
      };
  }
}

export type DirectHireInputParseResult =
  | { readonly ok: true; readonly structuredInputs: Record<string, unknown> }
  | { readonly ok: false; readonly error: string; readonly fieldId?: string };

function parseJsonField(
  raw: string,
  fieldId: string,
  requireObject: boolean,
): { ok: true; value: unknown } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: `${fieldId} is required.` };
  }
  try {
    const value: unknown = JSON.parse(trimmed);
    if (requireObject) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return {
          ok: false,
          error: `${fieldId} must be a JSON object.`,
        };
      }
    }
    return { ok: true, value };
  } catch {
    return {
      ok: false,
      error: `${fieldId} must be valid JSON syntax for the transport envelope.`,
    };
  }
}

export function parseDirectHireInputs(args: {
  readonly kind: HireServiceKind;
  readonly raw: Record<string, string>;
}): DirectHireInputParseResult {
  switch (args.kind) {
    case "json-validation": {
      const dataParsed = parseJsonField(args.raw.data ?? "", "data", false);
      if (!dataParsed.ok) {
        return { ok: false, error: dataParsed.error, fieldId: "data" };
      }
      const schemaParsed = parseJsonField(args.raw.schema ?? "", "schema", true);
      if (!schemaParsed.ok) {
        return { ok: false, error: schemaParsed.error, fieldId: "schema" };
      }
      return {
        ok: true,
        structuredInputs: {
          data: dataParsed.value,
          schema: schemaParsed.value as Record<string, unknown>,
        },
      };
    }
    case "token-security-scan": {
      const address = (args.raw.address ?? "").trim();
      const chain = (args.raw.chain ?? "").trim();
      if (!/^0x[a-fA-F0-9]{40}$/.test(address)) {
        return {
          ok: false,
          error: "Enter a valid 0x-prefixed 20-byte address.",
          fieldId: "address",
        };
      }
      if (!chain) {
        return { ok: false, error: "Chain is required.", fieldId: "chain" };
      }
      return { ok: true, structuredInputs: { address, chain } };
    }
    case "wallet-facts": {
      const address = (args.raw.address ?? "").trim();
      if (!/^0x[a-fA-F0-9]{40}$/.test(address)) {
        return {
          ok: false,
          error: "Enter a valid 0x-prefixed 20-byte address.",
          fieldId: "address",
        };
      }
      return { ok: true, structuredInputs: { address } };
    }
    case "trade-signal": {
      const symbol = (args.raw.symbol ?? "").trim();
      const chain = (args.raw.chain ?? "").trim();
      if (!symbol) {
        return { ok: false, error: "Symbol is required.", fieldId: "symbol" };
      }
      if (!chain) {
        return { ok: false, error: "Chain is required.", fieldId: "chain" };
      }
      return { ok: true, structuredInputs: { symbol, chain } };
    }
    case "notarize": {
      const sha256 = (args.raw.sha256 ?? "").trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(sha256)) {
        return {
          ok: false,
          error: "SHA-256 must be 64 hex characters.",
          fieldId: "sha256",
        };
      }
      return { ok: true, structuredInputs: { sha256 } };
    }
    case "quicknode-block-number":
      return { ok: true, structuredInputs: {} };
    case "protocol-demo":
    case "jambo-historical":
      return {
        ok: false,
        error: "Hiring unavailable through AgentHire for this service.",
      };
  }
}

export function buildQuickNodeDirectDemoIntent(): ConversationalDemoIntent | null {
  const svc = getCuratedDemoService("quicknode-0g-galileo-latest-block");
  if (!svc) return null;
  return {
    kind: "quicknode-latest-block",
    serviceId: "quicknode-0g-galileo-latest-block",
    title: svc.title,
    purpose: svc.purpose,
    operator: "QuickNode",
    network: "base-sepolia",
    networkLabel: "Base Sepolia",
    networkCaip2: "eip155:84532",
    endpoint: svc.endpoint,
    identityLabel:
      "Independent x402 service (no verified ERC-8004 identity)",
    paymentMethods: ["manual", "autonomous"],
    quotedPriceLabel: "0.001 USDC",
    requestBody: buildQuickNodeJsonRpcBody("eth_blockNumber"),
    method: "eth_blockNumber",
  };
}
