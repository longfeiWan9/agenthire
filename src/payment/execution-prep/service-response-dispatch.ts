/**
 * D13.4 Task E — Adapter-based service response dispatch.
 *
 * Separates: authorization / paid HTTP / service HTTP / schema / meaning / settlement.
 * Agent402 valid=false is a legitimate service result, not payment failure.
 */

import {
  classifyJsonValidationServiceResult,
  JSON_VALIDATION_ADAPTER_ID,
  validateJsonValidationOutput,
} from "../../adapters/agent402-json-validation.ts";
import {
  validateWalletFactsOutput,
  WALLET_FACTS_ADAPTER_ID,
} from "../../adapters/pga-wallet-facts.ts";
import {
  QUICKINTEL_SCAN_ADAPTER_ID,
  validateQuickIntelScanOutput,
} from "../../adapters/quickintel-token-scan.ts";
import {
  SYS84_SIGNAL_ADAPTER_ID,
  validateSys84TradeSignalOutput,
} from "../../adapters/sys84-trade-signal.ts";
import {
  AGENTKOIN_NOTARIZE_ADAPTER_ID,
  validateAgentKoinNotarizeOutput,
} from "../../adapters/agentkoin-notarize.ts";
import { validateJamboDemoResponse } from "./jambo-response.ts";

export type ServiceOutcomeClassification =
  | {
      readonly kind: "service_ok";
      readonly adapterId: string;
      readonly meaning: string;
      readonly details: Record<string, unknown>;
    }
  | {
      readonly kind: "service_business_negative";
      readonly adapterId: string;
      readonly meaning: string;
      readonly details: Record<string, unknown>;
      /** Payment may still have settled — not an auto payment failure. */
      readonly paymentFailure: false;
    }
  | {
      readonly kind: "service_schema_invalid";
      readonly adapterId: string;
      readonly meaning: string;
      readonly paymentFailure: false;
    }
  | {
      readonly kind: "service_http_failed";
      readonly adapterId: string;
      readonly meaning: string;
      readonly httpStatus: number | null;
    }
  | {
      readonly kind: "unsupported_adapter";
      readonly adapterId: string;
      readonly meaning: string;
    };

export type LayeredExecutionClassification = {
  readonly authorizationOk: boolean;
  readonly paidHttpStatus: number | null;
  readonly paidHttpOk: boolean;
  readonly service: ServiceOutcomeClassification;
  readonly settlementClass:
    | "verified"
    | "provider_claimed"
    | "missing_txHash"
    | "deferred"
    | "failed"
    | "reconciliation_required"
    | "service_success_without_verified_settlement"
    | "not_evaluated";
  readonly notes: readonly string[];
};

export function dispatchServiceResponse(input: {
  readonly adapterId: string;
  readonly httpStatus: number | null;
  readonly body: unknown;
}): ServiceOutcomeClassification {
  if (input.httpStatus == null || input.httpStatus < 200 || input.httpStatus >= 300) {
    return {
      kind: "service_http_failed",
      adapterId: input.adapterId,
      meaning: "service HTTP not successful",
      httpStatus: input.httpStatus,
    };
  }

  if (input.adapterId === JSON_VALIDATION_ADAPTER_ID) {
    const classified = classifyJsonValidationServiceResult(input.body);
    if (classified.kind === "invocationFailure") {
      return {
        kind: "service_schema_invalid",
        adapterId: input.adapterId,
        meaning: classified.reason,
        paymentFailure: false,
      };
    }
    if (classified.valid === false) {
      return {
        kind: "service_business_negative",
        adapterId: input.adapterId,
        meaning: "json-validation returned valid=false (legitimate service result)",
        details: { valid: false, errors: classified.errors },
        paymentFailure: false,
      };
    }
    const schema = validateJsonValidationOutput(input.body);
    return {
      kind: "service_ok",
      adapterId: input.adapterId,
      meaning: "json-validation valid=true",
      details: schema.ok
        ? { valid: schema.value.valid, errors: schema.value.errors }
        : {},
    };
  }

  if (input.adapterId === WALLET_FACTS_ADAPTER_ID) {
    const validated = validateWalletFactsOutput(input.body);
    if (!validated.ok) {
      return {
        kind: "service_schema_invalid",
        adapterId: input.adapterId,
        meaning: validated.message,
        paymentFailure: false,
      };
    }
    return {
      kind: "service_ok",
      adapterId: input.adapterId,
      meaning: "wallet-facts response schema ok",
      details: {
        address: validated.value.address,
        chain_id: validated.value.chain_id,
      },
    };
  }

  if (input.adapterId === QUICKINTEL_SCAN_ADAPTER_ID) {
    const validated = validateQuickIntelScanOutput(input.body);
    if (!validated.ok) {
      return {
        kind: "service_schema_invalid",
        adapterId: input.adapterId,
        meaning: validated.message,
        paymentFailure: false,
      };
    }
    return {
      kind: "service_ok",
      adapterId: input.adapterId,
      meaning:
        "quickintel scan fixture/result ok — findings are not a safety guarantee",
      details: {
        fixtureLabel: validated.value.fixtureLabel,
        disclaimer: validated.value.disclaimer,
      },
    };
  }

  if (input.adapterId === SYS84_SIGNAL_ADAPTER_ID) {
    const validated = validateSys84TradeSignalOutput(input.body);
    if (!validated.ok) {
      return {
        kind: "service_schema_invalid",
        adapterId: input.adapterId,
        meaning: validated.message,
        paymentFailure: false,
      };
    }
    return {
      kind: "service_ok",
      adapterId: input.adapterId,
      meaning: "sys84 trade-signal attributed — AgentHire does not trade",
      details: {
        action: validated.value.action,
        attribution: validated.value.attribution,
        fixtureLabel: validated.value.fixtureLabel,
      },
    };
  }

  if (input.adapterId === AGENTKOIN_NOTARIZE_ADAPTER_ID) {
    const validated = validateAgentKoinNotarizeOutput(input.body);
    if (!validated.ok) {
      return {
        kind: "service_schema_invalid",
        adapterId: input.adapterId,
        meaning: validated.message,
        paymentFailure: false,
      };
    }
    return {
      kind: "service_ok",
      adapterId: input.adapterId,
      meaning: validated.value.acknowledgementOnly
        ? "agentkoin acknowledgement fixture — not verified notarization"
        : "agentkoin notarize response schema ok",
      details: {
        jobId: validated.value.jobId,
        acknowledgementOnly: validated.value.acknowledgementOnly,
        fixtureLabel: validated.value.fixtureLabel,
      },
    };
  }

  if (
    input.adapterId === "adapter:jambo-demo@1.0" ||
    input.adapterId === "jambo-demo"
  ) {
    const jambo = validateJamboDemoResponse({
      httpStatus: input.httpStatus ?? 0,
      body: input.body,
    });
    if (!jambo.ok) {
      return {
        kind: "service_schema_invalid",
        adapterId: input.adapterId,
        meaning: jambo.reasons.join("; ") || "jambo demo validation failed",
        paymentFailure: false,
      };
    }
    return {
      kind: "service_ok",
      adapterId: input.adapterId,
      meaning: "jambo demo response ok",
      details: {},
    };
  }

  return {
    kind: "unsupported_adapter",
    adapterId: input.adapterId,
    meaning: "no service response dispatcher registered",
  };
}

export function classifyLayeredExecution(input: {
  readonly authorizationOk: boolean;
  readonly paidHttpStatus: number | null;
  readonly adapterId: string;
  readonly serviceBody: unknown;
  readonly settlementVerified: boolean | null;
  readonly txHash: string | null;
  readonly providerClaimedSettlement: boolean;
}): LayeredExecutionClassification {
  const paidHttpOk =
    input.paidHttpStatus != null &&
    input.paidHttpStatus >= 200 &&
    input.paidHttpStatus < 300;
  const service = dispatchServiceResponse({
    adapterId: input.adapterId,
    httpStatus: input.paidHttpStatus,
    body: input.serviceBody,
  });

  let settlementClass: LayeredExecutionClassification["settlementClass"] =
    "not_evaluated";
  if (input.settlementVerified === true) {
    settlementClass = "verified";
  } else if (input.settlementVerified === false && input.txHash) {
    settlementClass = "failed";
  } else if (!input.txHash && paidHttpOk) {
    settlementClass =
      service.kind === "service_ok"
        ? "service_success_without_verified_settlement"
        : "missing_txHash";
  } else if (input.providerClaimedSettlement && !input.txHash) {
    settlementClass = "provider_claimed";
  } else if (input.settlementVerified == null && paidHttpOk) {
    settlementClass = "deferred";
  } else if (!paidHttpOk && input.authorizationOk) {
    settlementClass = "reconciliation_required";
  }

  const notes: string[] = [];
  if (service.kind === "service_business_negative") {
    notes.push(
      "service returned business-negative result — not auto-classified as payment failure",
    );
  }
  if (settlementClass === "service_success_without_verified_settlement") {
    notes.push("HTTP/service success without independently verified settlement");
  }

  return {
    authorizationOk: input.authorizationOk,
    paidHttpStatus: input.paidHttpStatus,
    paidHttpOk,
    service,
    settlementClass,
    notes,
  };
}
