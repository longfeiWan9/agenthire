/**
 * D12.2-B — Server-side EIP-712 cryptographic verification for Architecture A.
 *
 * Uses viem verifyTypedData / recoverTypedDataAddress against the exact
 * stored typed-data. SYNTHETIC_EIP3009_SIGNATURE sentinel equality is NOT
 * cryptographic verification and is rejected here.
 *
 * ISOLATED_TEST_SIGNER_ONLY / NO_REAL_WALLET_SIGNING / GATE_CLOSED by default.
 */

import {
  getAddress,
  isAddressEqual,
  recoverTypedDataAddress,
  verifyTypedData,
} from "viem";
import { SYNTHETIC_EIP3009_SIGNATURE } from "../x402-buyer/mock-signer.ts";
import type { TypedDataSignRequest } from "./guarded-signer-adapter.ts";
import { fingerprintTypedData } from "./browser-signing-session.ts";

export const EIP712_CRYPTO_VERIFY_MODE =
  "D12.2B_EIP712_CRYPTO_VERIFY / SENTINEL_NEQ_CRYPTO" as const;

export class Eip712SignatureVerifyError extends Error {
  readonly code:
    | "SENTINEL_NOT_CRYPTO"
    | "INVALID_SIGNATURE"
    | "WRONG_SIGNER"
    | "TYPED_DATA_DRIFT"
    | "EXPIRED"
    | "NOT_YET_VALID"
    | "REPLAY_NONCE"
    | "DOMAIN_MISMATCH"
    | "AMOUNT_MISMATCH"
    | "NORMALIZE_FAILED";
  constructor(code: Eip712SignatureVerifyError["code"], message: string) {
    super(message);
    this.name = "Eip712SignatureVerifyError";
    this.code = code;
  }
}

export type NormalizedEip712TypedData = {
  readonly domain: {
    readonly name: string;
    readonly version: string;
    readonly chainId: number;
    readonly verifyingContract: `0x${string}`;
  };
  readonly types: {
    readonly TransferWithAuthorization: readonly {
      readonly name: string;
      readonly type: string;
    }[];
  };
  readonly primaryType: "TransferWithAuthorization";
  readonly message: {
    readonly from: `0x${string}`;
    readonly to: `0x${string}`;
    readonly value: bigint;
    readonly validAfter: bigint;
    readonly validBefore: bigint;
    readonly nonce: `0x${string}`;
  };
};

function asBigInt(value: unknown, field: string): bigint {
  try {
    if (typeof value === "bigint") return value;
    if (typeof value === "number" && Number.isFinite(value)) return BigInt(value);
    if (typeof value === "string" && value.trim() !== "") return BigInt(value);
  } catch {
    /* fall through */
  }
  throw new Eip712SignatureVerifyError(
    "NORMALIZE_FAILED",
    `cannot normalize ${field} to bigint`,
  );
}

/**
 * Normalize SDK / browser typed-data into a viem-safe EIP-712 payload.
 * Checksums addresses; coerces uint256 fields to bigint.
 */
export function normalizeEip712TypedDataForVerify(
  request: TypedDataSignRequest,
): NormalizedEip712TypedData {
  if (request.primaryType !== "TransferWithAuthorization") {
    throw new Eip712SignatureVerifyError(
      "DOMAIN_MISMATCH",
      `primaryType ${request.primaryType} ≠ TransferWithAuthorization`,
    );
  }
  const transferTypes = request.types.TransferWithAuthorization;
  if (!Array.isArray(transferTypes) || transferTypes.length === 0) {
    throw new Eip712SignatureVerifyError(
      "NORMALIZE_FAILED",
      "TransferWithAuthorization types missing",
    );
  }
  try {
    return {
      domain: {
        name: String(request.domain.name ?? ""),
        version: String(request.domain.version ?? ""),
        chainId: Number(request.domain.chainId),
        verifyingContract: getAddress(
          String(request.domain.verifyingContract ?? "0x0"),
        ) as `0x${string}`,
      },
      types: {
        TransferWithAuthorization: transferTypes.map((t) => ({
          name: String((t as { name: string }).name),
          type: String((t as { type: string }).type),
        })),
      },
      primaryType: "TransferWithAuthorization",
      message: {
        from: getAddress(String(request.message.from ?? "0x0")) as `0x${string}`,
        to: getAddress(String(request.message.to ?? "0x0")) as `0x${string}`,
        value: asBigInt(request.message.value, "value"),
        validAfter: asBigInt(request.message.validAfter, "validAfter"),
        validBefore: asBigInt(request.message.validBefore, "validBefore"),
        nonce: String(request.message.nonce ?? "0x") as `0x${string}`,
      },
    };
  } catch (err) {
    if (err instanceof Eip712SignatureVerifyError) throw err;
    throw new Eip712SignatureVerifyError(
      "NORMALIZE_FAILED",
      `typed-data normalize failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export type Eip712VerifyResult = {
  readonly mode: typeof EIP712_CRYPTO_VERIFY_MODE;
  readonly cryptoVerified: true;
  readonly recoveredAddress: `0x${string}`;
  readonly expectedPayer: `0x${string}`;
  readonly typedDataFingerprint: string;
  readonly nonce: `0x${string}`;
  readonly sentinelRejected: true;
};

/**
 * Cryptographically verify an EIP-712 signature against stored typed-data.
 * Rejects the synthetic sentinel explicitly (sentinel ≠ crypto verify).
 */
export async function verifyEip712PaymentSignature(input: {
  readonly typedData: TypedDataSignRequest;
  readonly signature: `0x${string}`;
  readonly expectedPayer: `0x${string}`;
  readonly expectedTypedDataFingerprint: string;
  readonly nowSec?: number;
  readonly consumedNonces?: ReadonlySet<string>;
}): Promise<Eip712VerifyResult> {
  if (input.signature === SYNTHETIC_EIP3009_SIGNATURE) {
    throw new Eip712SignatureVerifyError(
      "SENTINEL_NOT_CRYPTO",
      "SYNTHETIC_EIP3009_SIGNATURE sentinel equality is not cryptographic verification",
    );
  }

  if (
    fingerprintTypedData(input.typedData) !== input.expectedTypedDataFingerprint
  ) {
    throw new Eip712SignatureVerifyError(
      "TYPED_DATA_DRIFT",
      "stored typed-data fingerprint drift before crypto verify",
    );
  }

  const normalized = normalizeEip712TypedDataForVerify(input.typedData);
  const expectedPayer = getAddress(input.expectedPayer) as `0x${string}`;

  if (!isAddressEqual(normalized.message.from, expectedPayer)) {
    throw new Eip712SignatureVerifyError(
      "WRONG_SIGNER",
      "typed-data message.from ≠ expected payer",
    );
  }

  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  if (normalized.message.validBefore <= BigInt(nowSec)) {
    throw new Eip712SignatureVerifyError(
      "EXPIRED",
      "typed-data validBefore is in the past",
    );
  }
  if (normalized.message.validAfter > BigInt(nowSec)) {
    throw new Eip712SignatureVerifyError(
      "NOT_YET_VALID",
      "typed-data validAfter is in the future",
    );
  }

  if (input.consumedNonces?.has(normalized.message.nonce.toLowerCase())) {
    throw new Eip712SignatureVerifyError(
      "REPLAY_NONCE",
      "typed-data nonce already consumed (replay)",
    );
  }

  let recovered: `0x${string}` | null = null;
  try {
    recovered = (await recoverTypedDataAddress({
      domain: normalized.domain,
      types: normalized.types,
      primaryType: normalized.primaryType,
      message: normalized.message,
      signature: input.signature,
    })) as `0x${string}`;
  } catch {
    recovered = null;
  }

  try {
    const ok = await verifyTypedData({
      address: expectedPayer,
      domain: normalized.domain,
      types: normalized.types,
      primaryType: normalized.primaryType,
      message: normalized.message,
      signature: input.signature,
    });
    if (!ok) {
      // Recovered signer (when available) distinguishes wrong-account vs digest mismatch.
      // Do not log or retain the raw signature.
      const hint =
        recovered != null
          ? isAddressEqual(recovered, expectedPayer)
            ? `recovered=${getAddress(recovered)} matches expected payer but verifyTypedData=false (digest/format mismatch)`
            : `recovered=${getAddress(recovered)} ≠ expected payer ${expectedPayer} (wrong signing account or smart-account signature)`
          : "recovered signer unavailable (malformed signature or non-EOA scheme)";
      throw new Eip712SignatureVerifyError(
        "INVALID_SIGNATURE",
        `viem verifyTypedData returned false for expected payer; ${hint}`,
      );
    }
  } catch (err) {
    if (err instanceof Eip712SignatureVerifyError) throw err;
    throw new Eip712SignatureVerifyError(
      "INVALID_SIGNATURE",
      `EIP-712 crypto verify failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (recovered == null) {
    throw new Eip712SignatureVerifyError(
      "INVALID_SIGNATURE",
      "signature verified but recoverTypedDataAddress failed",
    );
  }

  if (!isAddressEqual(recovered, expectedPayer)) {
    throw new Eip712SignatureVerifyError(
      "WRONG_SIGNER",
      `recovered signer ${recovered} ≠ expected payer ${expectedPayer}`,
    );
  }

  return {
    mode: EIP712_CRYPTO_VERIFY_MODE,
    cryptoVerified: true,
    recoveredAddress: getAddress(recovered) as `0x${string}`,
    expectedPayer,
    typedDataFingerprint: input.expectedTypedDataFingerprint,
    nonce: normalized.message.nonce,
    sentinelRejected: true,
  };
}

/** Assert amount/domain fields match expected pin terms (extra reject axes). */
export function assertEip712MatchesPinTerms(input: {
  readonly typedData: TypedDataSignRequest;
  readonly amountAtomic: string;
  readonly eip712Name: string;
  readonly eip712Version: string;
  readonly chainId: number;
  readonly verifyingContract: `0x${string}`;
  readonly payTo: `0x${string}`;
}): void {
  const n = normalizeEip712TypedDataForVerify(input.typedData);
  if (n.domain.name !== input.eip712Name || n.domain.version !== input.eip712Version) {
    throw new Eip712SignatureVerifyError(
      "DOMAIN_MISMATCH",
      "EIP-712 domain name/version mismatch vs pin",
    );
  }
  if (n.domain.chainId !== input.chainId) {
    throw new Eip712SignatureVerifyError(
      "DOMAIN_MISMATCH",
      "EIP-712 domain.chainId mismatch vs pin",
    );
  }
  if (!isAddressEqual(n.domain.verifyingContract, getAddress(input.verifyingContract))) {
    throw new Eip712SignatureVerifyError(
      "DOMAIN_MISMATCH",
      "EIP-712 verifyingContract mismatch vs pin",
    );
  }
  if (n.message.value.toString() !== input.amountAtomic) {
    throw new Eip712SignatureVerifyError(
      "AMOUNT_MISMATCH",
      "EIP-712 message.value ≠ pinned amount",
    );
  }
  if (!isAddressEqual(n.message.to, getAddress(input.payTo))) {
    throw new Eip712SignatureVerifyError(
      "AMOUNT_MISMATCH",
      "EIP-712 message.to ≠ pinned payTo",
    );
  }
}
