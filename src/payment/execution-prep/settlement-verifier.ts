/**
 * D9.2-C / D9.3-A — Settlement verification helpers.
 *
 * Fixture path for offline payment tests. Live path uses an injected viem-like
 * read-only receipt reader (createReadOnlyClient in operators). Never claims
 * AgentHire settlement from PAYMENT-RESPONSE alone.
 */

import {
  getAddress,
  isAddressEqual,
  isHex,
  parseAbiItem,
  decodeEventLog,
  type Hex,
  type Log,
} from "viem";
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
  readonly source: "fixture" | "live-readonly";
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
    source: "fixture",
  };
}

export type ReadOnlyReceiptClient = {
  getTransactionReceipt(args: {
    hash: `0x${string}`;
  }): Promise<{
    status: "success" | "reverted";
    logs: readonly Log[];
  } | null>;
};

const transferEvent = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);

/**
 * Live read-only settlement check via injected public client.
 * Payment tests should prefer fixtures; this path is for readiness wiring.
 */
export async function verifySettlementLiveReadonly(input: {
  readonly client: ReadOnlyReceiptClient;
  readonly txHash: `0x${string}`;
  readonly expected: SettlementExpectation;
}): Promise<SettlementVerificationResult> {
  const reasons: string[] = [];
  if (!isHex(input.txHash) || input.txHash.length !== 66) {
    return {
      verified: false,
      settlementClaimedByAgentHire: false,
      reasons: ["txHash not 32-byte hex"],
      fixtureStatus: null,
      source: "live-readonly",
    };
  }

  let receipt: Awaited<ReturnType<ReadOnlyReceiptClient["getTransactionReceipt"]>>;
  try {
    receipt = await input.client.getTransactionReceipt({ hash: input.txHash });
  } catch (err) {
    return {
      verified: false,
      settlementClaimedByAgentHire: false,
      reasons: [
        `rpc error: ${err instanceof Error ? err.message : String(err)}`,
      ],
      fixtureStatus: "not_found",
      source: "live-readonly",
    };
  }

  if (!receipt) {
    return {
      verified: false,
      settlementClaimedByAgentHire: false,
      reasons: ["receipt not found"],
      fixtureStatus: "not_found",
      source: "live-readonly",
    };
  }
  if (receipt.status !== "success") {
    reasons.push(`tx status=${receipt.status}`);
  }

  let matchedTransfer = false;
  for (const log of receipt.logs) {
    if (
      !isAddressEqual(getAddress(log.address), getAddress(input.expected.asset))
    ) {
      continue;
    }
    try {
      const decoded = decodeEventLog({
        abi: [transferEvent],
        data: log.data,
        topics: log.topics as [Hex, ...Hex[]],
      });
      if (decoded.eventName !== "Transfer") continue;
      const args = decoded.args as {
        from: `0x${string}`;
        to: `0x${string}`;
        value: bigint;
      };
      if (!isAddressEqual(getAddress(args.to), getAddress(input.expected.payTo))) {
        continue;
      }
      if (args.value.toString() !== input.expected.amountAtomic) {
        reasons.push(
          `Transfer value ${args.value.toString()} ≠ ${input.expected.amountAtomic}`,
        );
        continue;
      }
      if (
        input.expected.payer &&
        !isAddressEqual(getAddress(args.from), getAddress(input.expected.payer))
      ) {
        reasons.push("Transfer from ≠ expected payer");
        continue;
      }
      matchedTransfer = true;
    } catch {
      // not a Transfer log
    }
  }
  if (!matchedTransfer) {
    reasons.push("no matching ERC-20 Transfer to payTo/amount");
  }

  return {
    verified: reasons.length === 0,
    settlementClaimedByAgentHire: false,
    reasons,
    fixtureStatus: receipt.status === "success" ? "success" : "reverted",
    source: "live-readonly",
  };
}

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
