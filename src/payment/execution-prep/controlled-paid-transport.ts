/**
 * D9.2-C C3 — Controlled single-attempt paid transport.
 *
 * Live paid HTTP is closed by default (NO_LIVE_PAYMENT).
 * Mock path reuses A2 mock transport and requires a reserved attempt ledger entry.
 */

import {
  createMockPaymentTransport,
  denyRealFetch,
  type MockPaymentTransport,
} from "../x402-buyer/mock-transport.ts";
import type { MockPaidRequestBinding, MockTransportResult } from "../x402-buyer/types.ts";
import type { AttemptLedger, AttemptRecord } from "./attempt-ledger.ts";

export class ControlledPaidTransportError extends Error {
  readonly code:
    | "LIVE_TRANSPORT_CLOSED"
    | "ATTEMPT_NOT_RESERVED"
    | "ATTEMPT_MISMATCH"
    | "MAX_ATTEMPTS_EXCEEDED";
  constructor(
    code: ControlledPaidTransportError["code"],
    message: string,
  ) {
    super(message);
    this.name = "ControlledPaidTransportError";
    this.code = code;
  }
}

export type ControlledPaidTransport = {
  readonly livePaidEnabled: false;
  readonly maxAttempts: 1;
  submitMockPaid(input: {
    readonly record: AttemptRecord;
    readonly binding: MockPaidRequestBinding;
    readonly paymentSignatureHeader: string;
    readonly responseFixture?: MockTransportResult;
  }): MockTransportResult;
  /** Always throws — live path unavailable in D9.2-C. */
  submitLivePaid(): never;
};

export function createControlledPaidTransport(options: {
  readonly ledger: AttemptLedger;
  readonly allowedBinding: MockPaidRequestBinding;
  readonly mockTransport?: MockPaymentTransport;
}): ControlledPaidTransport {
  const mock =
    options.mockTransport ??
    createMockPaymentTransport({ allowedBinding: options.allowedBinding });

  return {
    livePaidEnabled: false,
    maxAttempts: 1,
    submitMockPaid(input) {
      if (input.record.status !== "reserved") {
        throw new ControlledPaidTransportError(
          "ATTEMPT_NOT_RESERVED",
          `attempt ${input.record.attemptId} status=${input.record.status}`,
        );
      }
      if (input.binding.attemptId !== input.record.attemptId) {
        throw new ControlledPaidTransportError(
          "ATTEMPT_MISMATCH",
          "binding.attemptId ≠ reserved attemptId",
        );
      }
      // Enforce single-attempt: any non-reserved prior completed/failed for same
      // attemptId already blocked by ledger transitions; binding open check is
      // on reserve. Here we also refuse if ledger already has >0 completed for binding.
      const priorPaid = options.ledger
        .list()
        .filter(
          (r) =>
            r.bindingKey === input.record.bindingKey &&
            (r.status === "completed" || r.status === "failed") &&
            r.attemptId !== input.record.attemptId,
        );
      if (priorPaid.length > 0) {
        throw new ControlledPaidTransportError(
          "MAX_ATTEMPTS_EXCEEDED",
          "binding already consumed a prior attempt",
        );
      }
      return mock.submitPaidMock({
        binding: input.binding,
        paymentSignatureHeader: input.paymentSignatureHeader,
        responseFixture: input.responseFixture,
      });
    },
    submitLivePaid(): never {
      denyRealFetch();
      throw new ControlledPaidTransportError(
        "LIVE_TRANSPORT_CLOSED",
        "Live paid transport is closed in D9.2-C (NO_LIVE_PAYMENT)",
      );
    },
  };
}
