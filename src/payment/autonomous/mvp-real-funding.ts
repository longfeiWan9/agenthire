/**
 * Real MetaMask USDC funding helpers (Base Sepolia).
 * Offline/demo uses mocked EIP-1193; live broadcast is gated separately.
 *
 * - Plain ERC-20 transfer only (no approve)
 * - Exact amount = session budget
 * - No auto-retry / refill
 */

import { encodeFunctionData, type Hex } from "viem";
import {
  pinsForChain,
  SEPOLIA_QUICKNODE_PINS,
  type MvpSessionPins,
} from "./mvp-session-pins.ts";
import {
  MVP_LIVE_SPEND_CEILING_ATOMIC,
  formatUsdcAtomic,
} from "./mvp-session-budget.ts";

export const MVP_REAL_FUNDING_VERSION = "d153mvp-final-real-funding@1" as const;

const ERC20_TRANSFER_ABI = [
  {
    type: "function",
    name: "transfer",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

export type MvpFundingRequest = {
  readonly chainId: MvpSessionPins["chainId"];
  readonly token: `0x${string}`;
  readonly sessionAddress: `0x${string}`;
  readonly amountAtomic: bigint;
  readonly sessionId: string;
  readonly from: `0x${string}`;
};

export type MvpFundingBuildResult =
  | {
      readonly ok: true;
      readonly request: MvpFundingRequest;
      readonly tx: {
        readonly to: `0x${string}`;
        readonly data: Hex;
        readonly value: "0x0";
        readonly from: `0x${string}`;
        readonly chainId: MvpSessionPins["chainIdHex"];
      };
      readonly summary: string;
      readonly liveCeilingAtomic: typeof MVP_LIVE_SPEND_CEILING_ATOMIC;
      readonly withinLiveCeiling: boolean;
      readonly noApproval: true;
    }
  | { readonly ok: false; readonly reason: string };

export function buildUsdcTransferFundingTx(input: {
  readonly sessionId: string;
  readonly sessionAddress: `0x${string}`;
  readonly amountAtomic: bigint;
  readonly from: `0x${string}`;
  readonly allowAboveLiveCeiling?: boolean;
  /** Defaults to Base Sepolia. Mainnet funding uses chain 8453 USDC. */
  readonly chainId?: 84532 | 8453;
}): MvpFundingBuildResult {
  if (!input.sessionId) {
    return { ok: false, reason: "missing_session_id" };
  }
  if (!/^0x[a-fA-F0-9]{40}$/.test(input.sessionAddress)) {
    return { ok: false, reason: "invalid_session_address" };
  }
  if (!/^0x[a-fA-F0-9]{40}$/.test(input.from)) {
    return { ok: false, reason: "invalid_from_address" };
  }
  if (input.amountAtomic <= 0n) {
    return { ok: false, reason: "invalid_amount" };
  }
  const withinLiveCeiling =
    input.amountAtomic <= MVP_LIVE_SPEND_CEILING_ATOMIC;
  if (!withinLiveCeiling && input.allowAboveLiveCeiling !== true) {
    return {
      ok: false,
      reason: `live_budget_exceeds_approved_ceiling:${formatUsdcAtomic(MVP_LIVE_SPEND_CEILING_ATOMIC)}_USDC`,
    };
  }

  const data = encodeFunctionData({
    abi: ERC20_TRANSFER_ABI,
    functionName: "transfer",
    args: [input.sessionAddress, input.amountAtomic],
  });

  const pins =
    pinsForChain(input.chainId ?? SEPOLIA_QUICKNODE_PINS.chainId) ??
    SEPOLIA_QUICKNODE_PINS;
  const request: MvpFundingRequest = {
    chainId: pins.chainId,
    token: pins.asset,
    sessionAddress: input.sessionAddress,
    amountAtomic: input.amountAtomic,
    sessionId: input.sessionId,
    from: input.from,
  };

  return {
    ok: true,
    request,
    tx: {
      to: pins.asset,
      data,
      value: "0x0",
      from: input.from,
      chainId: pins.chainIdHex,
    },
    summary: `Transfer ${formatUsdcAtomic(input.amountAtomic)} USDC to session ${input.sessionAddress} (no approve)`,
    liveCeilingAtomic: MVP_LIVE_SPEND_CEILING_ATOMIC,
    withinLiveCeiling,
    noApproval: true,
  };
}

export type Eip1193FundingProvider = {
  request(args: {
    readonly method: string;
    readonly params?: readonly unknown[];
  }): Promise<unknown>;
};

export type SubmitFundingResult = {
  readonly status: ReturnType<typeof classifyFundingOutcome>["status"];
  readonly message: string;
  readonly txHash: string | null;
  readonly noApproval: true;
  readonly noAutoRetry: true;
};

/**
 * Submit a plain USDC transfer via EIP-1193.
 * Caller must pass a built ok funding tx. No approve. No auto-retry/refill.
 * Duplicate in-flight requests are rejected by the optional lock.
 */
const inFlightBySession = new Set<string>();

export async function submitUsdcFundingViaEip1193(input: {
  readonly provider: Eip1193FundingProvider;
  readonly built: Extract<MvpFundingBuildResult, { ok: true }>;
  readonly waitForReceipt?: boolean;
  readonly getReceipt?: (txHash: string) => Promise<"success" | "reverted" | "pending">;
}): Promise<SubmitFundingResult> {
  const sessionId = input.built.request.sessionId;
  if (inFlightBySession.has(sessionId)) {
    return {
      status: "unknown",
      message: "A funding request is already in progress for this session.",
      txHash: null,
      noApproval: true,
      noAutoRetry: true,
    };
  }
  inFlightBySession.add(sessionId);
  try {
    const txHash = (await input.provider.request({
      method: "eth_sendTransaction",
      params: [input.built.tx],
    })) as string;
    if (input.waitForReceipt && input.getReceipt && txHash) {
      const receiptStatus = await input.getReceipt(txHash);
      const classified = classifyFundingOutcome({
        txHash,
        receiptStatus,
        chainId: input.built.request.chainId,
      });
      return {
        ...classified,
        txHash,
        noApproval: true,
        noAutoRetry: true,
      };
    }
    const classified = classifyFundingOutcome({
      txHash,
      receiptStatus: "pending",
      chainId: input.built.request.chainId,
    });
    return {
      ...classified,
      txHash,
      noApproval: true,
      noAutoRetry: true,
    };
  } catch (error) {
    const classified = classifyFundingOutcome({
      error,
      chainId: input.built.request.chainId,
    });
    return {
      ...classified,
      txHash: null,
      noApproval: true,
      noAutoRetry: true,
    };
  } finally {
    inFlightBySession.delete(sessionId);
  }
}

/** Test helper — clear duplicate-funding lock between cases. */
export function resetFundingInFlightLocksForTests(): void {
  inFlightBySession.clear();
}

/** Classify wallet/RPC funding outcomes for UI (no auto-retry). */
export function classifyFundingOutcome(input: {
  readonly error?: unknown;
  readonly receiptStatus?: "success" | "reverted" | "pending" | null;
  readonly txHash?: string | null;
  readonly chainId?: 84532 | 8453;
}): {
  readonly status:
    | "confirmed"
    | "pending"
    | "rejected"
    | "reverted"
    | "insufficient"
    | "wrong_network"
    | "unknown";
  readonly message: string;
} {
  const err = input.error;
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : err
          ? JSON.stringify(err)
          : "";
  if (/user rejected|denied|ACTION_REJECTED|4001/i.test(msg)) {
    return {
      status: "rejected",
      message: "Wallet rejected the funding transfer.",
    };
  }
  if (/insufficient|exceeds balance/i.test(msg)) {
    return {
      status: "insufficient",
      message: "Insufficient USDC in the connected wallet for this transfer.",
    };
  }
  const networkLabel =
    input.chainId === 8453 ? "Base Mainnet" : "Base Sepolia";
  if (/chain|network|84532|8453/i.test(msg) && /wrong|mismatch|unsupported/i.test(msg)) {
    return {
      status: "wrong_network",
      message: `Switch to ${networkLabel} before funding.`,
    };
  }
  if (input.receiptStatus === "pending" || (!input.receiptStatus && input.txHash)) {
    return {
      status: "pending",
      message: "Funding transaction submitted — waiting for confirmation.",
    };
  }
  if (input.receiptStatus === "reverted") {
    return {
      status: "reverted",
      message: "Funding transaction reverted on-chain.",
    };
  }
  if (input.receiptStatus === "success") {
    return {
      status: "confirmed",
      message: `Funding confirmed on ${networkLabel}.`,
    };
  }
  return {
    status: "unknown",
    message: msg || "Funding outcome unclear — no automatic retry.",
  };
}
