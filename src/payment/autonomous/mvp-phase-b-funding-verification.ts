/**
 * Phase B funding acceptance checks (read-only verification helpers).
 * Used by operator checklist + offline unit tests. No signing, no broadcast.
 */

import { getAddress, type Hex, type Log } from "viem";
import { G1_BASE_SEPOLIA_USDC } from "./eip3009-demo-session-constants.ts";
import { MVP_LIVE_SPEND_CEILING_ATOMIC } from "./mvp-session-budget.ts";

export const PHASE_B_FUNDING_VERIFY_VERSION =
  "d153mvp-phase-b-funding-verify@1" as const;

/** Official Base Sepolia USDC (Circle). */
export const PHASE_B_USDC = G1_BASE_SEPOLIA_USDC;
export const PHASE_B_CHAIN_ID = 84532 as const;
export const PHASE_B_MAX_FUND_ATOMIC = MVP_LIVE_SPEND_CEILING_ATOMIC;

/** keccak256("Transfer(address,address,uint256)") */
export const ERC20_TRANSFER_TOPIC0 =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" as const;

export type FundingReceiptLike = {
  readonly status?: string | number | null;
  readonly transactionHash?: string | null;
  readonly logs?: readonly Partial<Log>[] | null;
};

export type FundingVerificationInput = {
  readonly chainId: number;
  readonly tokenAddress: `0x${string}`;
  readonly sessionAddress: `0x${string}`;
  readonly ownerAddress: `0x${string}`;
  readonly expectedAmountAtomic: bigint;
  readonly receipt: FundingReceiptLike;
  readonly onChainSessionBalanceAtomic: bigint;
  readonly sessionMode?: "offline" | "live";
  readonly fundingSource?: "none" | "mock" | "on_chain";
};

export type FundingCheck =
  | { readonly id: string; readonly ok: true; readonly detail: string }
  | { readonly id: string; readonly ok: false; readonly detail: string };

export type FundingVerificationResult = {
  readonly version: typeof PHASE_B_FUNDING_VERIFY_VERSION;
  readonly ok: boolean;
  readonly checks: readonly FundingCheck[];
  readonly matchedTransfer:
    | {
        readonly token: `0x${string}`;
        readonly from: `0x${string}`;
        readonly to: `0x${string}`;
        readonly value: bigint;
      }
    | null;
};

function topicAddress(topic: string | null | undefined): `0x${string}` | null {
  if (!topic || !/^0x[0-9a-fA-F]{64}$/.test(topic)) return null;
  return getAddress(`0x${topic.slice(26)}`);
}

function parseReceiptStatus(
  status: string | number | null | undefined,
): "success" | "reverted" | "unknown" {
  if (status === "0x1" || status === 1 || status === "1") return "success";
  if (status === "0x0" || status === 0 || status === "0") return "reverted";
  return "unknown";
}

function findMatchingUsdcTransfer(input: {
  readonly logs: readonly Partial<Log>[];
  readonly token: `0x${string}`;
  readonly from: `0x${string}`;
  readonly to: `0x${string}`;
  readonly value: bigint;
}): {
  readonly token: `0x${string}`;
  readonly from: `0x${string}`;
  readonly to: `0x${string}`;
  readonly value: bigint;
} | null {
  for (const log of input.logs) {
    if (!log.address || !log.topics || log.topics.length < 3) continue;
    if (getAddress(log.address) !== getAddress(input.token)) continue;
    if ((log.topics[0] ?? "").toLowerCase() !== ERC20_TRANSFER_TOPIC0) continue;
    const from = topicAddress(log.topics[1] ?? null);
    const to = topicAddress(log.topics[2] ?? null);
    if (!from || !to) continue;
    if (getAddress(from) !== getAddress(input.from)) continue;
    if (getAddress(to) !== getAddress(input.to)) continue;
    let value = 0n;
    try {
      value = BigInt(log.data ?? "0x0");
    } catch {
      continue;
    }
    if (value !== input.value) continue;
    return { token: getAddress(input.token), from, to, value };
  }
  return null;
}

/**
 * Verify a funding receipt is insufficient alone — token, destination, amount,
 * Transfer event, and on-chain session balance must all agree.
 */
export function verifyPhaseBFunding(
  input: FundingVerificationInput,
): FundingVerificationResult {
  const checks: FundingCheck[] = [];

  const chainOk = input.chainId === PHASE_B_CHAIN_ID;
  checks.push({
    id: "chain_id",
    ok: chainOk,
    detail: chainOk
      ? `chainId ${input.chainId} (Base Sepolia)`
      : `wrong chainId ${input.chainId}; expected ${PHASE_B_CHAIN_ID}`,
  });

  let tokenOk = false;
  try {
    tokenOk =
      getAddress(input.tokenAddress) === getAddress(PHASE_B_USDC);
  } catch {
    tokenOk = false;
  }
  checks.push({
    id: "token_address",
    ok: tokenOk,
    detail: tokenOk
      ? `USDC ${PHASE_B_USDC}`
      : `token ${input.tokenAddress} is not official Base Sepolia USDC`,
  });

  const amountOk =
    input.expectedAmountAtomic > 0n &&
    input.expectedAmountAtomic <= PHASE_B_MAX_FUND_ATOMIC;
  checks.push({
    id: "amount_within_ceiling",
    ok: amountOk,
    detail: amountOk
      ? `amount ${input.expectedAmountAtomic.toString()} ≤ ${PHASE_B_MAX_FUND_ATOMIC.toString()}`
      : `amount ${input.expectedAmountAtomic.toString()} outside (0, ${PHASE_B_MAX_FUND_ATOMIC}]`,
  });

  const receiptStatus = parseReceiptStatus(input.receipt.status ?? null);
  checks.push({
    id: "receipt_status",
    ok: receiptStatus === "success",
    detail:
      receiptStatus === "success"
        ? "receipt status success"
        : `receipt status ${receiptStatus} (pending/reverted/unknown is not acceptance)`,
  });

  const logs = input.receipt.logs ?? [];
  const matched = findMatchingUsdcTransfer({
    logs,
    token: PHASE_B_USDC,
    from: input.ownerAddress,
    to: input.sessionAddress,
    value: input.expectedAmountAtomic,
  });
  checks.push({
    id: "transfer_event",
    ok: matched != null,
    detail: matched
      ? `Transfer ${matched.value.toString()} USDC atomic from ${matched.from} → ${matched.to}`
      : "no matching ERC-20 Transfer event (token/from/to/value)",
  });

  const balanceOk =
    input.onChainSessionBalanceAtomic >= input.expectedAmountAtomic;
  checks.push({
    id: "on_chain_session_balance",
    ok: balanceOk,
    detail: balanceOk
      ? `session balance ${input.onChainSessionBalanceAtomic.toString()} ≥ funded amount`
      : `session balance ${input.onChainSessionBalanceAtomic.toString()} below funded amount ${input.expectedAmountAtomic.toString()}`,
  });

  if (input.sessionMode === "live") {
    const sourceOk = input.fundingSource === "on_chain";
    checks.push({
      id: "live_funding_source",
      ok: sourceOk,
      detail: sourceOk
        ? "live session fundingSource=on_chain"
        : `live session fundingSource=${input.fundingSource ?? "unset"} (mock cannot activate live)`,
    });
  }

  // Receipt alone is never enough: require Transfer match + balance.
  const ok =
    checks.every((c) => c.ok) &&
    matched != null &&
    receiptStatus === "success" &&
    balanceOk;

  return {
    version: PHASE_B_FUNDING_VERIFY_VERSION,
    ok,
    checks,
    matchedTransfer: matched,
  };
}

/** Encode a Transfer log for offline tests. */
export function encodeTestTransferLog(input: {
  readonly token?: `0x${string}`;
  readonly from: `0x${string}`;
  readonly to: `0x${string}`;
  readonly value: bigint;
}): Partial<Log> {
  const pad = (addr: string) =>
    `0x${"0".repeat(24)}${addr.slice(2).toLowerCase()}` as Hex;
  return {
    address: input.token ?? PHASE_B_USDC,
    topics: [
      ERC20_TRANSFER_TOPIC0,
      pad(getAddress(input.from)),
      pad(getAddress(input.to)),
    ],
    data: `0x${input.value.toString(16).padStart(64, "0")}` as Hex,
  };
}

export const PHASE_B_ONE_SHOT_LIMITS = {
  chainId: PHASE_B_CHAIN_ID,
  token: PHASE_B_USDC,
  maxFundAtomic: PHASE_B_MAX_FUND_ATOMIC,
  maxFundHuman: "0.001",
  attempts: 1 as const,
  autoRetry: false,
  autoRefill: false,
  fallback: false,
  networkSwitchFallback: false,
} as const;
