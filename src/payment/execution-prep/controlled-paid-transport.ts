/**
 * D9.2-C / D9.3-A — Controlled single-attempt paid transport.
 *
 * Live paid HTTP remains closed unless the live execution gate is open
 * (it is not in D9.3-A). Mock path stays isolated.
 */

import {
  createMockPaymentTransport,
  denyRealFetch,
  type MockPaymentTransport,
} from "../x402-buyer/mock-transport.ts";
import type { MockPaidRequestBinding, MockTransportResult } from "../x402-buyer/types.ts";
import type { AttemptLedger, AttemptRecord } from "./attempt-ledger.ts";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  type LiveExecutionGate,
} from "./execution-gate.ts";

export class ControlledPaidTransportError extends Error {
  readonly code:
    | "LIVE_TRANSPORT_CLOSED"
    | "GATE_CLOSED"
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
  readonly livePaidEnabled: boolean;
  readonly maxAttempts: 1;
  submitMockPaid(input: {
    readonly record: AttemptRecord;
    readonly binding: MockPaidRequestBinding;
    readonly paymentSignatureHeader: string;
    readonly responseFixture?: MockTransportResult;
  }): MockTransportResult;
  submitLivePaid(input?: {
    readonly record?: AttemptRecord;
    readonly binding?: MockPaidRequestBinding;
    readonly paymentSignatureHeader?: string;
  }): Promise<never>;
};

export function createControlledPaidTransport(options: {
  readonly ledger: AttemptLedger;
  readonly allowedBinding: MockPaidRequestBinding;
  readonly mockTransport?: MockPaymentTransport;
  readonly gate?: LiveExecutionGate;
}): ControlledPaidTransport {
  const mock =
    options.mockTransport ??
    createMockPaymentTransport({ allowedBinding: options.allowedBinding });
  const gate = options.gate ?? CLOSED_LIVE_EXECUTION_GATE;

  return {
    get livePaidEnabled() {
      return gate.open === true && gate.livePaymentAuthorized === true;
    },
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
    async submitLivePaid(): Promise<never> {
      if (!gate.open || gate.livePaymentAuthorized !== true) {
        throw new ControlledPaidTransportError(
          "GATE_CLOSED",
          "Live paid transport gate is closed (NO_LIVE_PAYMENT)",
        );
      }
      denyRealFetch();
      throw new ControlledPaidTransportError(
        "LIVE_TRANSPORT_CLOSED",
        "Live paid transport implementation remains unavailable",
      );
    },
  };
}
