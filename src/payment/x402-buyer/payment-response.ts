/**
 * D9.2-A2 — Payment-response parsing and outcome classification (offline).
 *
 * Never claim facilitator verification or settlement success from mock paths.
 */

import { x402Client } from "@x402/core/client";
import { x402HTTPClient } from "@x402/core/http";
import type { PaymentOutcome, PaymentOutcomeClass } from "./types.ts";

export type ParsedPaymentResponse = {
  readonly present: boolean;
  readonly rawHeader: string | null;
  readonly settle: {
    readonly success: boolean;
    readonly transaction: string | null;
    readonly network: string | null;
    readonly errorReason: string | null;
  } | null;
  readonly parseError: string | null;
  readonly settlementClaimedByAgentHire: false;
};

/**
 * Attempt to decode PAYMENT-RESPONSE via official SDK helpers.
 * Failures are recorded; success flags are never promoted to AgentHire settlement.
 */
export function parsePaymentResponseHeader(
  getHeader: (name: string) => string | null | undefined,
): ParsedPaymentResponse {
  const raw =
    getHeader("PAYMENT-RESPONSE") ??
    getHeader("payment-response") ??
    null;

  if (!raw) {
    return {
      present: false,
      rawHeader: null,
      settle: null,
      parseError: null,
      settlementClaimedByAgentHire: false,
    };
  }

  try {
    const client = new x402Client();
    const http = new x402HTTPClient(client);
    const settle = http.getPaymentSettleResponse((name) => {
      if (name.toLowerCase() === "payment-response") return raw;
      return null;
    });
    return {
      present: true,
      rawHeader: raw,
      settle: {
        success: Boolean(settle.success),
        transaction: settle.transaction ?? null,
        network: settle.network != null ? String(settle.network) : null,
        errorReason: settle.errorReason ?? null,
      },
      parseError: null,
      settlementClaimedByAgentHire: false,
    };
  } catch (err) {
    return {
      present: true,
      rawHeader: raw,
      settle: null,
      parseError: err instanceof Error ? err.message : String(err),
      settlementClaimedByAgentHire: false,
    };
  }
}

export function classifyBuyerOutcome(input: {
  readonly classification: PaymentOutcomeClass;
  readonly notes?: readonly string[];
}): PaymentOutcome {
  return {
    classification: input.classification,
    success: false,
    settlementClaimed: false,
    facilitatorVerified: false,
    notes: input.notes ?? [],
  };
}

export function classifyAfterMockPaidSubmit(input: {
  readonly transportStatus: number;
  readonly paymentResponse: ParsedPaymentResponse;
}): PaymentOutcome {
  const notes: string[] = [
    `mock transport status=${input.transportStatus}`,
    "networkIssued=false",
    "settlement never claimed from mock path",
  ];

  if (input.paymentResponse.parseError) {
    return classifyBuyerOutcome({
      classification: "AMBIGUOUS_OUTCOME",
      notes: [...notes, `payment-response parse error: ${input.paymentResponse.parseError}`],
    });
  }

  if (input.transportStatus === 402) {
    return classifyBuyerOutcome({
      classification: "PAYMENT_REQUIRED_UNCHANGED",
      notes,
    });
  }

  if (input.paymentResponse.present && input.paymentResponse.settle?.success) {
    // Even if a fixture header decodes success=true, AgentHire does not claim settlement.
    return classifyBuyerOutcome({
      classification: "SETTLEMENT_NOT_CLAIMED",
      notes: [
        ...notes,
        "decoded settle.success=true in fixture — AgentHire still settlementClaimed=false",
      ],
    });
  }

  return classifyBuyerOutcome({
    classification: "MOCK_PAID_REQUEST_RECORDED",
    notes,
  });
}
