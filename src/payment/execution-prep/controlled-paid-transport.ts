/**
 * D9.2-C / D9.3-A / D9.3-B — Controlled single-attempt paid transport.
 *
 * Live paid HTTP remains closed unless the live execution gate is open.
 * Authorized branch performs exactly one fetch when gate + reservation allow.
 * Stage 1 keeps the gate closed (NO_LIVE_PAYMENT).
 */

import {
  createMockPaymentTransport,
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
    | "MAX_ATTEMPTS_EXCEEDED"
    | "LIVE_FETCH_FAILED";
  constructor(
    code: ControlledPaidTransportError["code"],
    message: string,
  ) {
    super(message);
    this.name = "ControlledPaidTransportError";
    this.code = code;
  }
}

export type LivePaidResult = {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  readonly networkIssued: true;
  readonly synthetic: false;
  readonly attemptId: string;
};

export type ControlledPaidTransport = {
  readonly livePaidEnabled: boolean;
  readonly maxAttempts: 1;
  submitMockPaid(input: {
    readonly record: AttemptRecord;
    readonly binding: MockPaidRequestBinding;
    readonly paymentSignatureHeader: string;
    readonly responseFixture?: MockTransportResult;
  }): MockTransportResult;
  submitLivePaid(input: {
    readonly record: AttemptRecord;
    readonly binding: MockPaidRequestBinding;
    readonly paymentSignatureHeader: string;
    readonly fetchImpl?: typeof fetch;
  }): Promise<LivePaidResult>;
};

function assertReservedBinding(
  ledger: AttemptLedger,
  record: AttemptRecord,
  binding: MockPaidRequestBinding,
): void {
  if (record.status !== "reserved") {
    throw new ControlledPaidTransportError(
      "ATTEMPT_NOT_RESERVED",
      `attempt ${record.attemptId} status=${record.status}`,
    );
  }
  if (binding.attemptId !== record.attemptId) {
    throw new ControlledPaidTransportError(
      "ATTEMPT_MISMATCH",
      "binding.attemptId ≠ reserved attemptId",
    );
  }
  if (binding.url !== record.endpointUrl || binding.method !== record.method) {
    throw new ControlledPaidTransportError(
      "ATTEMPT_MISMATCH",
      "binding method/url ≠ reserved attempt",
    );
  }
  const priorPaid = ledger
    .list()
    .filter(
      (r) =>
        r.bindingKey === record.bindingKey &&
        (r.status === "completed" || r.status === "failed") &&
        r.attemptId !== record.attemptId,
    );
  if (priorPaid.length > 0) {
    throw new ControlledPaidTransportError(
      "MAX_ATTEMPTS_EXCEEDED",
      "binding already consumed a prior attempt",
    );
  }
}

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
      assertReservedBinding(options.ledger, input.record, input.binding);
      return mock.submitPaidMock({
        binding: input.binding,
        paymentSignatureHeader: input.paymentSignatureHeader,
        responseFixture: input.responseFixture,
      });
    },
    async submitLivePaid(input): Promise<LivePaidResult> {
      if (!gate.open || gate.livePaymentAuthorized !== true) {
        throw new ControlledPaidTransportError(
          "GATE_CLOSED",
          "Live paid transport gate is closed (NO_LIVE_PAYMENT)",
        );
      }
      assertReservedBinding(options.ledger, input.record, input.binding);
      if (
        input.binding.method !== options.allowedBinding.method ||
        input.binding.url !== options.allowedBinding.url ||
        input.binding.attemptId !== options.allowedBinding.attemptId
      ) {
        throw new ControlledPaidTransportError(
          "ATTEMPT_MISMATCH",
          "live binding ≠ allowedBinding",
        );
      }

      const fetchImpl = input.fetchImpl ?? globalThis.fetch;
      const init: RequestInit = {
        method: input.binding.method,
        headers: {
          Accept: "application/json",
          [input.binding.paymentHeaderName]: input.paymentSignatureHeader,
        },
        redirect: "manual",
        signal: AbortSignal.timeout(input.binding.timeoutMs),
      };
      if (input.binding.body != null) {
        init.body =
          typeof input.binding.body === "string"
            ? input.binding.body
            : JSON.stringify(input.binding.body);
        (init.headers as Record<string, string>)["Content-Type"] =
          "application/json";
      }

      let res: Response;
      try {
        res = await fetchImpl(input.binding.url, init);
      } catch (err) {
        throw new ControlledPaidTransportError(
          "LIVE_FETCH_FAILED",
          `live paid fetch failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }

      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        headers[k] = v;
      });
      let body: unknown = null;
      const text = await res.text();
      try {
        body = text.length > 0 ? JSON.parse(text) : null;
      } catch {
        body = text;
      }

      return {
        status: res.status,
        headers,
        body,
        networkIssued: true,
        synthetic: false,
        attemptId: input.record.attemptId,
      };
    },
  };
}
