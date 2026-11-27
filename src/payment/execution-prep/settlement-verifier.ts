/**
 * D9.2-C C4 — Minimal read-only settlement verification helpers.
 *
 * Uses viem address/amount normalization against fixtures. Network RPC is
 * injected and unused by default offline tests. Never claims settlement from
 * mock PAYMENT-RESPONSE alone.
 */

import { getAddress, isAddressEqual, isHex } from "viem";
import { parsePaymentResponseHeader } from "../x402-buyer/payment-response.ts";

export type SettlementFixture = {
  readonly network: "eip155:84532" | "eip155:8453";
  readonly txHash: `0x${string}`;
  readonly status: "success" | "reverted" | "not_found";
  readonly transfer?: {
    readonly asset: `0x${string}`;
    readonly from: `0x${string}`;
    readonly to: `0x${string}`;
    readonly amountAtomic: string;
  };
};

export type SettlementExpectation = {
  readonly network: "eip155:84532" | "eip155:8453";
  readonly asset: `0x${string}`;
  readonly payTo: `0x${string}`;
  readonly amountAtomic: string;
  readonly payer?: `0x${string}`;
};

export type SettlementVerificationResult = {
  readonly verified: boolean;
  readonly settlementClaimedByAgentHire: false;
  readonly reasons: readonly string[];
  readonly fixtureStatus: SettlementFixture["status"] | null;
};

export function verifySettlementFixture(
  fixture: SettlementFixture,
  expected: SettlementExpectation,
): SettlementVerificationResult {
  const reasons: string[] = [];
  if (fixture.network !== expected.network) {
    reasons.push("network mismatch");
  }
  if (!isHex(fixture.txHash) || fixture.txHash.length !== 66) {
    reasons.push("txHash not 32-byte hex");
  }
  if (fixture.status !== "success") {
    reasons.push(`fixture status=${fixture.status}`);
  }
  if (!fixture.transfer) {
    reasons.push("transfer missing on fixture");
  } else {
    if (
      !isAddressEqual(getAddress(fixture.transfer.asset), getAddress(expected.asset))
    ) {
      reasons.push("asset mismatch");
    }
    if (
      !isAddressEqual(getAddress(fixture.transfer.to), getAddress(expected.payTo))
    ) {
      reasons.push("payTo mismatch");
    }
    if (fixture.transfer.amountAtomic !== expected.amountAtomic) {
      reasons.push("amount mismatch");
    }
    if (
      expected.payer &&
      !isAddressEqual(getAddress(fixture.transfer.from), getAddress(expected.payer))
    ) {
      reasons.push("payer mismatch");
    }
  }

  return {
    verified: reasons.length === 0,
    settlementClaimedByAgentHire: false,
    reasons,
    fixtureStatus: fixture.status,
  };
}

/**
 * Decode PAYMENT-RESPONSE if present, but never elevate to AgentHire settlement claim.
 */
export function inspectPaymentResponseWithoutClaim(headers: Record<string, string>): {
  readonly present: boolean;
  readonly settleSuccess: boolean | null;
  readonly settlementClaimedByAgentHire: false;
  readonly parseError: string | null;
} {
  const parsed = parsePaymentResponseHeader(
    (name) => headers[name] ?? headers[name.toLowerCase()] ?? null,
  );
  return {
    present: parsed.present,
    settleSuccess: parsed.settle ? parsed.settle.success : null,
    settlementClaimedByAgentHire: false,
    parseError: parsed.parseError,
  };
}
