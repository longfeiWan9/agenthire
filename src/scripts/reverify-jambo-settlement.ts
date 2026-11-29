/**
 * D9.4-A — Read-only re-verification of the historical Jambo settlement tx.
 *
 * READ_ONLY_CHAIN_RPC / NO_SIGNING / NO_LIVE_PAYMENT / NO_PRIVATE_KEYS
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  decodeEventLog,
  getAddress,
  isAddressEqual,
  parseAbi,
  parseAbiItem,
  type Hex,
  type Log,
} from "viem";
import { createReadOnlyClient } from "../config/rpc.ts";
import { verifySettlementLiveReadonly } from "../payment/execution-prep/settlement-verifier.ts";

const TX =
  "0x2f7d97d05138b6db2e1b538a8499dff0a57b4b12cfd7e78dc3def9d0127171bc" as const;
const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as const;
const PAYER = "0xd388aB098ed3E84c0D808776440B48F685198498" as const;
const PAY_TO = "0x2B7B74C4d8d3B4f6c6f5F01b0c2d9b0b2b2d8C3A" as const;
const AMOUNT = "1000";
const ATTEMPT_ID = "d93d-stage2-attempt-1";

async function main(): Promise<void> {
  const client = createReadOnlyClient(84532);
  const chainId = await client.getChainId();
  const receipt = await client.getTransactionReceipt({ hash: TX });
  if (!receipt) {
    throw new Error("receipt not found");
  }
  const block = await client.getBlock({ blockNumber: receipt.blockNumber });
  const latest = await client.getBlock({ blockTag: "latest" });

  const transferEvent = parseAbiItem(
    "event Transfer(address indexed from, address indexed to, uint256 value)",
  );
  const authEvent = parseAbiItem(
    "event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)",
  );

  const transfers: Array<Record<string, unknown>> = [];
  const authorizationUsedEvents: Array<Record<string, unknown>> = [];

  for (const log of receipt.logs as readonly Log[]) {
    if (!isAddressEqual(getAddress(log.address), getAddress(USDC))) continue;
    try {
      const decoded = decodeEventLog({
        abi: [transferEvent],
        data: log.data,
        topics: log.topics as [Hex, ...Hex[]],
      });
      if (decoded.eventName === "Transfer") {
        const args = decoded.args as {
          from: `0x${string}`;
          to: `0x${string}`;
          value: bigint;
        };
        transfers.push({
          logIndex: Number(log.logIndex),
          from: args.from,
          to: args.to,
          value: args.value.toString(),
          matched:
            isAddressEqual(args.from, getAddress(PAYER)) &&
            isAddressEqual(args.to, getAddress(PAY_TO)) &&
            args.value.toString() === AMOUNT,
        });
      }
    } catch {
      // not Transfer
    }
    try {
      const decoded = decodeEventLog({
        abi: [authEvent],
        data: log.data,
        topics: log.topics as [Hex, ...Hex[]],
      });
      if (decoded.eventName === "AuthorizationUsed") {
        const args = decoded.args as {
          authorizer: `0x${string}`;
          nonce: Hex;
        };
        authorizationUsedEvents.push({
          logIndex: Number(log.logIndex),
          authorizer: args.authorizer,
          nonce: args.nonce,
        });
      }
    } catch {
      // not AuthorizationUsed
    }
  }

  let authorizationState: boolean | null = null;
  const nonce =
    (authorizationUsedEvents[0]?.nonce as Hex | undefined) ?? null;
  if (nonce) {
    try {
      authorizationState = await client.readContract({
        address: USDC,
        abi: parseAbi([
          "function authorizationState(address authorizer, bytes32 nonce) view returns (bool)",
        ]),
        functionName: "authorizationState",
        args: [PAYER, nonce],
      });
    } catch {
      authorizationState = null;
    }
  }

  const settlement = await verifySettlementLiveReadonly({
    client,
    txHash: TX,
    expected: {
      network: "eip155:84532",
      asset: USDC,
      payTo: PAY_TO,
      amountAtomic: AMOUNT,
      payer: PAYER,
      attemptId: ATTEMPT_ID,
    },
  });

  const out = {
    verifiedAt: new Date().toISOString(),
    mode: "READ_ONLY_CHAIN_RPC / NO_SIGNING / NO_LIVE_PAYMENT",
    rpcOrigin: "https://sepolia.base.org",
    chainId,
    txHash: TX,
    receiptStatus: receipt.status,
    blockNumber: receipt.blockNumber.toString(),
    blockTimestamp: new Date(Number(block.timestamp) * 1000).toISOString(),
    blockTimestampUnix: block.timestamp.toString(),
    latestBlockNumber: latest.number?.toString() ?? null,
    latestBlockTimestamp: latest.timestamp
      ? new Date(Number(latest.timestamp) * 1000).toISOString()
      : null,
    latestBlockTimestampUnix: latest.timestamp?.toString() ?? null,
    usdc: USDC,
    transfers,
    authorizationUsedEvents,
    authorizationNonce: nonce,
    authorizationStateUsed: authorizationState,
    explorerUrl: `https://sepolia.basescan.org/tx/${TX}`,
    matchingTransferFound: transfers.some((t) => t.matched === true),
    settlementVerifier: settlement,
    correlationMethod:
      "receipt_transfer_plus_authorization_used_event_plus_authorizationState",
    settlementClaimedByAgentHire: false,
  };

  const dir = join(process.cwd(), "docs/day9/evidence/d94a");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "d94a-jambo-receipt-reverify.json");
  writeFileSync(path, `${JSON.stringify(out, null, 2)}\n`, "utf8");
  console.log(JSON.stringify(out, null, 2));
  console.log(`wrote ${path}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
