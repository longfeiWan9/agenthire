/**
 * D9.2-A2 — Guarded mock EVM signer for offline x402 buyer tests.
 *
 * Default: REJECT_ALL (fail closed).
 * Armed mode: OFFLINE_SYNTHETIC_ONLY — returns a clearly invalid synthetic
 * signature that must never be treated as settlement-eligible.
 *
 * NO_REAL_SIGNING / NO_PRIVATE_KEYS.
 */

import type { MockSignerCallRecord, MockSignerMode } from "./types.ts";
import type { BuyerClientErrorCode } from "./types.ts";

/** 65-byte synthetic ECDSA-shaped value — not derived from any private key. */
export const SYNTHETIC_EIP3009_SIGNATURE =
  ("0x" +
    "4d4f434b5f583430325f42555945525f5349474e41545552455f4f46464c494e45" + // MOCK_X402_BUYER_SIGNATURE_OFFLINE
    "00000000000000000000000000000000000000000000000000000000000000" +
    "1b") as `0x${string}`;

export const MOCK_SIGNER_ADDRESS =
  "0x1111111111111111111111111111111111111111" as const;

export class MockSignerError extends Error {
  readonly code: BuyerClientErrorCode;
  constructor(code: BuyerClientErrorCode, message: string) {
    super(message);
    this.name = "MockSignerError";
    this.code = code;
  }
}

export type GuardedMockSigner = {
  readonly address: `0x${string}`;
  readonly mode: MockSignerMode;
  readonly synthetic: true;
  readonly settlementEligible: false;
  readonly calls: readonly MockSignerCallRecord[];
  signTypedData(message: {
    domain: Record<string, unknown>;
    types: Record<string, unknown>;
    primaryType: string;
    message: Record<string, unknown>;
  }): Promise<`0x${string}`>;
};

export function createGuardedMockSigner(options?: {
  readonly address?: `0x${string}`;
  readonly mode?: MockSignerMode;
}): GuardedMockSigner {
  const mode: MockSignerMode = options?.mode ?? "REJECT_ALL";
  const address = (options?.address ?? MOCK_SIGNER_ADDRESS) as `0x${string}`;
  const calls: MockSignerCallRecord[] = [];

  return {
    address,
    mode,
    synthetic: true,
    settlementEligible: false,
    get calls() {
      return calls;
    },
    async signTypedData(params) {
      const record: MockSignerCallRecord = {
        primaryType: params.primaryType,
        domain: { ...params.domain },
        message: { ...params.message },
        at: new Date(0).toISOString(), // deterministic in tests when clock mocked; otherwise recorded
      };
      // Prefer deterministic timestamp for offline fixtures.
      record.at; // keep field
      calls.push({
        ...record,
        at: `mock-call-${calls.length + 1}`,
      });

      if (mode === "REJECT_ALL") {
        throw new MockSignerError(
          "SIGNER_NOT_ARMED",
          "Guarded mock signer is REJECT_ALL — offline synthetic arm required; real signing prohibited",
        );
      }
      if (mode !== "OFFLINE_SYNTHETIC_ONLY") {
        throw new MockSignerError(
          "SIGNER_REJECTED",
          `unsupported mock signer mode: ${String(mode)}`,
        );
      }
      if (params.primaryType !== "TransferWithAuthorization") {
        throw new MockSignerError(
          "TYPED_DATA_VALIDATION_FAILED",
          `mock signer refuses primaryType "${params.primaryType}"`,
        );
      }
      return SYNTHETIC_EIP3009_SIGNATURE;
    },
  };
}
