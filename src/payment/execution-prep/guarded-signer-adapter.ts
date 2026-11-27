/**
 * D9.2-C C2 — Minimal guarded signer adapter.
 *
 * Interface for a future real signer. D9.2-C only wires mock / reject paths.
 * Typed-data is validated against the pinned offer before any sign invocation.
 * NO_REAL_SIGNING / NO_PRIVATE_KEYS.
 */

import { getAddress, isAddressEqual } from "viem";
import {
  createGuardedMockSigner,
  type GuardedMockSigner,
  SYNTHETIC_EIP3009_SIGNATURE,
} from "../x402-buyer/mock-signer.ts";
import type { PinnedPaymentOffer } from "../x402-buyer/types.ts";
import { JAMBO_SEPOLIA_SMOKE_SCOPE } from "./experimental-permission.ts";

export type TypedDataSignRequest = {
  readonly domain: Record<string, unknown>;
  readonly types: Record<string, unknown>;
  readonly primaryType: string;
  readonly message: Record<string, unknown>;
};

export type GuardedSignerAdapter = {
  readonly kind: "mock" | "rejecting" | "future-real-unwired";
  readonly address: `0x${string}`;
  readonly realSigningEnabled: false;
  readonly settlementEligible: false;
  signTypedData(request: TypedDataSignRequest): Promise<`0x${string}`>;
};

export class GuardedSignerAdapterError extends Error {
  readonly code:
    | "REAL_SIGNING_DISABLED"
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

/**
 * Validate EIP-3009 TransferWithAuthorization typed-data against pinned offer
 * before any signer backend is invoked.
 */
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
  if (BigInt(pinned.amount) > BigInt(JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic)) {
    throw new GuardedSignerAdapterError(
      "TYPED_DATA_MISMATCH",
      "amount exceeds Jambo smoke maxAmountAtomic",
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
        "Real signing is disabled in D9.2-C (NO_REAL_SIGNING)",
      );
    },
  };
}

/**
 * Mock-only adapter: validates typed-data, then delegates to A2 guarded mock
 * signer in OFFLINE_SYNTHETIC_ONLY mode.
 */
export function createMockGuardedSignerAdapter(options?: {
  readonly address?: `0x${string}`;
  readonly pinned: PinnedPaymentOffer;
  readonly backend?: GuardedMockSigner;
}): GuardedSignerAdapter {
  const pinned = options?.pinned;
  if (!pinned) {
    throw new GuardedSignerAdapterError(
      "TYPED_DATA_MISMATCH",
      "pinned offer required for mock adapter",
    );
  }
  const backend =
    options?.backend ??
    createGuardedMockSigner({
      address: options?.address,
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

/** Placeholder documenting future real signer wiring — always disabled. */
export function createUnwiredFutureRealSignerAdapter(
  address: `0x${string}`,
): GuardedSignerAdapter {
  return {
    kind: "future-real-unwired",
    address,
    realSigningEnabled: false,
    settlementEligible: false,
    async signTypedData() {
      throw new GuardedSignerAdapterError(
        "REAL_SIGNING_DISABLED",
        "Future real signer is unwired; D9.2-C does not load private keys",
      );
    },
  };
}
