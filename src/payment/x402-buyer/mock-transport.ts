/**
 * D9.2-A2 — Mock payment transport (network-isolated).
 *
 * Unpaid paths never auto-pay. Paid interface is mock-only and bound to an
 * exact destination/method/body/header/timeout/attempt. No redirects, no
 * wrapFetchWithPayment, no auto retries, no alternate offers.
 */

import type {
  BuyerClientErrorCode,
  MockPaidRequestBinding,
  MockTransportResult,
} from "./types.ts";

export class MockTransportError extends Error {
  readonly code: BuyerClientErrorCode;
  constructor(code: BuyerClientErrorCode, message: string) {
    super(message);
    this.name = "MockTransportError";
    this.code = code;
  }
}

export type UnpaidMockFetchResult = {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  readonly autoPaid: false;
  readonly networkIssued: false;
};

/**
 * Unpaid mock fetch — returns a preloaded 402 (or other) fixture.
 * Never invokes a payment client or signer.
 */
export function unpaidMockFetch(fixture: {
  readonly status: number;
  readonly headers?: Record<string, string>;
  readonly body?: unknown;
}): UnpaidMockFetchResult {
  return {
    status: fixture.status,
    headers: { ...(fixture.headers ?? {}) },
    body: fixture.body ?? null,
    autoPaid: false,
    networkIssued: false,
  };
}

export type MockPaymentTransport = {
  readonly networkIsolation: true;
  readonly realFetchDisabled: true;
  readonly calls: readonly MockPaidRequestBinding[];
  submitPaidMock(input: {
    readonly binding: MockPaidRequestBinding;
    readonly paymentSignatureHeader: string;
    readonly responseFixture?: MockTransportResult;
  }): MockTransportResult;
};

export function createMockPaymentTransport(options: {
  readonly allowedBinding: MockPaidRequestBinding;
}): MockPaymentTransport {
  const calls: MockPaidRequestBinding[] = [];
  const allowed = options.allowedBinding;

  return {
    networkIsolation: true,
    realFetchDisabled: true,
    get calls() {
      return calls;
    },
    submitPaidMock(input) {
      const b = input.binding;
      const checks: Array<[string, string, string]> = [
        ["method", allowed.method, b.method],
        ["url", allowed.url, b.url],
        ["attemptId", allowed.attemptId, b.attemptId],
        [
          "authorizationFingerprint",
          String(allowed.authorizationFingerprint),
          String(b.authorizationFingerprint),
        ],
        [
          "paymentHeaderName",
          allowed.paymentHeaderName,
          b.paymentHeaderName,
        ],
      ];
      for (const [field, exp, act] of checks) {
        if (exp !== act) {
          throw new MockTransportError(
            "TRANSPORT_BINDING_MISMATCH",
            `paid transport binding mismatch on ${field}`,
          );
        }
      }
      if (allowed.timeoutMs !== b.timeoutMs) {
        throw new MockTransportError(
          "TRANSPORT_BINDING_MISMATCH",
          "paid transport binding mismatch on timeoutMs",
        );
      }
      if (JSON.stringify(allowed.body) !== JSON.stringify(b.body)) {
        throw new MockTransportError(
          "TRANSPORT_BINDING_MISMATCH",
          "paid transport binding mismatch on body",
        );
      }
      if (!input.paymentSignatureHeader || input.paymentSignatureHeader.length < 8) {
        throw new MockTransportError(
          "TRANSPORT_BINDING_MISMATCH",
          "PAYMENT-SIGNATURE header missing for mock paid submit",
        );
      }
      // Explicit denial of redirects / external network.
      if (b.url.startsWith("http://") || b.url.startsWith("https://")) {
        // Still mock-only: we never fetch; URL is recorded for binding only.
      }
      calls.push({ ...b });
      return (
        input.responseFixture ?? {
          status: 200,
          headers: {
            "PAYMENT-RESPONSE": "mock-not-a-real-settle-response",
          },
          body: { mock: true, settlementClaimed: false },
          networkIssued: false,
          synthetic: true,
        }
      );
    },
  };
}

/** Fail-closed stand-in if any code path tries to use global fetch for paid work. */
export function denyRealFetch(): never {
  throw new MockTransportError(
    "TRANSPORT_NETWORK_ISOLATED",
    "Real fetch is disabled for D9.2-A2 paid paths (MOCK_TRANSPORT only)",
  );
}
