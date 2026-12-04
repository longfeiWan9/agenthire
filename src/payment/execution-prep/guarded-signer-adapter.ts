/**
 * D9.2-C / D9.3-A — Guarded signer adapter.
 *
 * Operator-controlled real signer may be injected, but remains unusable while
 * the live execution gate is closed. No credential loading from env/files.
 * NO_REAL_SIGNING in D9.3-A.
 */

import { getAddress, isAddressEqual } from "viem";
import {
  createGuardedMockSigner,
  type GuardedMockSigner,
  SYNTHETIC_EIP3009_SIGNATURE,
} from "../x402-buyer/mock-signer.ts";
import type { PinnedPaymentOffer } from "../x402-buyer/types.ts";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  type LiveExecutionGate,
} from "./execution-gate.ts";

export type TypedDataSignRequest = {
  readonly domain: Record<string, unknown>;
  readonly types: Record<string, unknown>;
  readonly primaryType: string;
  readonly message: Record<string, unknown>;
};

export type OperatorSignerBackend = {
  readonly address: `0x${string}`;
  signTypedData(request: TypedDataSignRequest): Promise<`0x${string}`>;
};

export type GuardedSignerAdapter = {
  readonly kind: "mock" | "rejecting" | "operator-controlled";
  readonly address: `0x${string}`;
  readonly realSigningEnabled: boolean;
  readonly settlementEligible: false;
  signTypedData(request: TypedDataSignRequest): Promise<`0x${string}`>;
};

export class GuardedSignerAdapterError extends Error {
  readonly code:
    | "REAL_SIGNING_DISABLED"
    | "GATE_CLOSED"
    | "TYPED_DATA_MISMATCH"
    | "UNSUPPORTED_PRIMARY_TYPE"
    | "SIGNER_REJECTED";
  constructor(
    code: GuardedSignerAdapterError["code"],
    message: string,
  ) {
    super(message);
    this.name = "GuardedSignerAdapterError";
    this.code = code;
  }
}

function chainIdFromNetwork(network: string): number {
  const parts = network.split(":");
  const id = Number(parts[1]);
  if (!Number.isFinite(id)) {
    throw new GuardedSignerAdapterError(
      "TYPED_DATA_MISMATCH",
      `cannot parse chainId from network ${network}`,
    );
  }
  return id;
}

export function validateEip3009TypedDataForPin(
  pinned: PinnedPaymentOffer,
  request: TypedDataSignRequest,
): void {
  if (request.primaryType !== "TransferWithAuthorization") {
    throw new GuardedSignerAdapterError(
      "UNSUPPORTED_PRIMARY_TYPE",
      `primaryType ${request.primaryType} ≠ TransferWithAuthorization`,
    );
  }
  const expectedChainId = chainIdFromNetwork(pinned.network);
  if (Number(request.domain.chainId) !== expectedChainId) {
    throw new GuardedSignerAdapterError(
      "TYPED_DATA_MISMATCH",
      `domain.chainId mismatch`,
    );
  }
  if (
    !isAddressEqual(
      getAddress(String(request.domain.verifyingContract ?? "0x0")),
      getAddress(pinned.asset),
    )
  ) {
    throw new GuardedSignerAdapterError(
      "TYPED_DATA_MISMATCH",
      "verifyingContract ≠ pinned asset",
    );
  }
  if (String(request.domain.name) !== String(pinned.extra.name)) {
    throw new GuardedSignerAdapterError(
      "TYPED_DATA_MISMATCH",
      "domain.name mismatch",
    );
  }
  if (String(request.domain.version) !== String(pinned.extra.version)) {
    throw new GuardedSignerAdapterError(
      "TYPED_DATA_MISMATCH",
      "domain.version mismatch",
    );
  }
  if (
    !isAddressEqual(
      getAddress(String(request.message.to ?? "0x0")),
      getAddress(pinned.payTo),
    )
  ) {
    throw new GuardedSignerAdapterError(
      "TYPED_DATA_MISMATCH",
      "message.to ≠ pinned payTo",
    );
  }
  const value = request.message.value;
  const valueStr =
    typeof value === "bigint" ? value.toString() : String(value ?? "");
  if (valueStr !== pinned.amount) {
    throw new GuardedSignerAdapterError(
      "TYPED_DATA_MISMATCH",
      "message.value ≠ pinned amount",
    );
  }
  // Amount ceiling is enforced by experiment scope / pin before this adapter.
  // Keep a fail-closed numeric sanity bound (1 USDC atomic max for MVP experiments).
  const ABSOLUTE_MAX_ATOMIC = 1_000_000n; // 1 USDC @ 6 decimals
  if (BigInt(pinned.amount) > ABSOLUTE_MAX_ATOMIC) {
    throw new GuardedSignerAdapterError(
      "TYPED_DATA_MISMATCH",
      "amount exceeds absolute MVP atomic ceiling",
    );
  }
}

export function createRejectingGuardedSignerAdapter(address?: `0x${string}`): GuardedSignerAdapter {
  const addr = (address ??
    "0x0000000000000000000000000000000000000001") as `0x${string}`;
  return {
    kind: "rejecting",
    address: addr,
    realSigningEnabled: false,
    settlementEligible: false,
    async signTypedData() {
      throw new GuardedSignerAdapterError(
        "REAL_SIGNING_DISABLED",
        "Real signing is disabled (NO_REAL_SIGNING)",
      );
    },
  };
}

export function createMockGuardedSignerAdapter(options: {
  readonly address?: `0x${string}`;
  readonly pinned: PinnedPaymentOffer;
  readonly backend?: GuardedMockSigner;
}): GuardedSignerAdapter {
  const pinned = options.pinned;
  const backend =
    options.backend ??
    createGuardedMockSigner({
      address: options.address,
      mode: "OFFLINE_SYNTHETIC_ONLY",
    });

  return {
    kind: "mock",
    address: backend.address,
    realSigningEnabled: false,
    settlementEligible: false,
    async signTypedData(request) {
      validateEip3009TypedDataForPin(pinned, request);
      const sig = await backend.signTypedData(request);
      if (sig !== SYNTHETIC_EIP3009_SIGNATURE) {
        throw new GuardedSignerAdapterError(
          "SIGNER_REJECTED",
          "mock adapter received non-synthetic signature",
        );
      }
      return sig;
    },
  };
}

/**
 * Operator-injected signer backend. Still refuses to sign while the live
 * execution gate is closed — completes the wiring without loading credentials.
 */
export function createOperatorControlledSignerAdapter(options: {
  readonly pinned: PinnedPaymentOffer;
  readonly backend: OperatorSignerBackend;
  readonly gate?: LiveExecutionGate;
}): GuardedSignerAdapter {
  const gate = options.gate ?? CLOSED_LIVE_EXECUTION_GATE;
  return {
    kind: "operator-controlled",
    address: options.backend.address,
    get realSigningEnabled() {
      return gate.open === true && gate.realSigningAuthorized === true;
    },
    settlementEligible: false,
    async signTypedData(request) {
      validateEip3009TypedDataForPin(options.pinned, request);
      if (!gate.open || gate.realSigningAuthorized !== true) {
        throw new GuardedSignerAdapterError(
          "GATE_CLOSED",
          "Operator signer is wired but live execution gate is closed (NO_REAL_SIGNING)",
        );
      }
      // Unreachable in D9.3-A because gate stays closed; kept for completeness.
      return options.backend.signTypedData(request);
    },
  };
}

/** Compatibility alias — prefer createOperatorControlledSignerAdapter. */
export function createUnwiredFutureRealSignerAdapter(
  address: `0x${string}`,
): GuardedSignerAdapter {
  return createRejectingGuardedSignerAdapter(address);
}
