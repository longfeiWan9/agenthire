/**
 * Live hire settlement verification (Base Sepolia USDC Transfer).
 * Read-only chain checks — no signing, no broadcast, no retry.
 */

import {
  createPublicClient,
  decodeEventLog,
  getAddress,
  http,
  parseAbiItem,
  type Hex,
} from "viem";
import { base, baseSepolia } from "viem/chains";
import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
} from "./eip3009-demo-session-constants.ts";

export const MVP_LIVE_SETTLEMENT_VERIFY_VERSION =
  "d153mvp-live-settlement-verify@1" as const;

const transferEvent = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);

export type LiveSettlementVerifyInput = {
  readonly txHash: string;
  readonly sessionAddress: `0x${string}`;
  readonly expectedAmountAtomic: bigint;
  readonly payTo?: `0x${string}`;
  readonly token?: `0x${string}`;
  /** Defaults to Base Sepolia. Pass 8453 to read a Base Mainnet receipt. */
  readonly chainId?: 84532 | 8453;
  /** Injected receipt for offline tests. */
  readonly receipt?: {
    readonly status: "success" | "reverted" | string;
    readonly logs: readonly {
      readonly address: `0x${string}`;
      readonly data: Hex;
      readonly topics: readonly Hex[];
    }[];
  };
};

export type LiveSettlementVerifyResult = {
  readonly version: typeof MVP_LIVE_SETTLEMENT_VERIFY_VERSION;
  readonly ok: boolean;
  readonly reason?: string;
  readonly txHash: `0x${string}` | null;
  readonly transfer:
    | {
        readonly token: `0x${string}`;
        readonly from: `0x${string}`;
        readonly to: `0x${string}`;
        readonly value: string;
      }
    | null;
};

function isTxHash(v: string): v is `0x${string}` {
  return /^0x[a-fA-F0-9]{64}$/.test(v);
}

/**
 * Verify seller-claimed settlement: success receipt + official USDC Transfer
 * from session → approved payTo for the exact hire amount.
 */
export async function verifyLiveHireSettlementOnChain(
  input: LiveSettlementVerifyInput,
): Promise<LiveSettlementVerifyResult> {
  if (!isTxHash(input.txHash)) {
    return {
      version: MVP_LIVE_SETTLEMENT_VERIFY_VERSION,
      ok: false,
      reason: "invalid_tx_hash",
      txHash: null,
      transfer: null,
    };
  }
  const token = getAddress(input.token ?? G1_BASE_SEPOLIA_USDC);
  const payTo = getAddress(input.payTo ?? G1_APPROVED_RECIPIENT);
  const from = getAddress(input.sessionAddress);

  let receipt = input.receipt;
  if (!receipt) {
    const mainnet = input.chainId === 8453;
    const client = createPublicClient({
      chain: mainnet ? base : baseSepolia,
      transport: http(
        mainnet ? "https://mainnet.base.org" : "https://sepolia.base.org",
      ),
    });
    try {
      const onChain = await client.getTransactionReceipt({
        hash: input.txHash,
      });
      receipt = {
        status: onChain.status,
        logs: onChain.logs.map((l) => ({
          address: l.address,
          data: l.data,
          topics: l.topics as Hex[],
        })),
      };
    } catch (e) {
      return {
        version: MVP_LIVE_SETTLEMENT_VERIFY_VERSION,
        ok: false,
        reason: `receipt_fetch_failed:${e instanceof Error ? e.message : "unknown"}`,
        txHash: input.txHash,
        transfer: null,
      };
    }
  }

  if (receipt.status !== "success" && receipt.status !== "0x1") {
    return {
      version: MVP_LIVE_SETTLEMENT_VERIFY_VERSION,
      ok: false,
      reason: `receipt_not_success:${String(receipt.status)}`,
      txHash: input.txHash,
      transfer: null,
    };
  }

  for (const log of receipt.logs) {
    if (getAddress(log.address) !== token) continue;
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
      if (getAddress(args.from) !== from) continue;
      if (getAddress(args.to) !== payTo) continue;
      if (args.value !== input.expectedAmountAtomic) continue;
      return {
        version: MVP_LIVE_SETTLEMENT_VERIFY_VERSION,
        ok: true,
        txHash: input.txHash,
        transfer: {
          token,
          from,
          to: payTo,
          value: args.value.toString(),
        },
      };
    } catch {
      continue;
    }
  }

  return {
    version: MVP_LIVE_SETTLEMENT_VERIFY_VERSION,
    ok: false,
    reason: "usdc_transfer_not_matched",
    txHash: input.txHash,
    transfer: null,
  };
}
