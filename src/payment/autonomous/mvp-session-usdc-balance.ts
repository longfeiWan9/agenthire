/**
 * Read-only Base Sepolia USDC balanceOf for session funding verification.
 * No signing, no transfers. Injectable transport for offline unit tests.
 */

import { createPublicClient, http, type Transport } from "viem";
import { base, baseSepolia } from "viem/chains";
import {
  AGENT402_MAINNET_PINS,
  SEPOLIA_QUICKNODE_PINS,
  type MvpSessionPins,
} from "./mvp-session-pins.ts";

export const MVP_SESSION_USDC_BALANCE_MODE =
  "READ_ONLY_BALANCE / NO_SIGN / NO_TRANSFER" as const;

const ERC20_BALANCE_ABI = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

export type UsdcBalanceReader = (input: {
  readonly address: `0x${string}`;
}) => Promise<bigint>;

let injectedReader: UsdcBalanceReader | null = null;

/** Test-only: inject a balance reader (cleared between tests). */
export function setUsdcBalanceReaderForTests(
  reader: UsdcBalanceReader | null,
): void {
  injectedReader = reader;
}

function defaultSepoliaRpcUrl(): string {
  return (
    process.env.BASE_SEPOLIA_RPC_URL?.trim() ||
    process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL?.trim() ||
    "https://sepolia.base.org"
  );
}

function defaultMainnetRpcUrl(): string {
  return (
    process.env.BASE_MAINNET_RPC_URL?.trim() ||
    process.env.NEXT_PUBLIC_BASE_RPC_URL?.trim() ||
    "https://mainnet.base.org"
  );
}

/** Which USDC and chain a balance read must use. A Sepolia balance is not mainnet funding. */
export function usdcBalanceTarget(chainId?: number): {
  readonly chainId: MvpSessionPins["chainId"];
  readonly token: `0x${string}`;
  readonly chainName: "base" | "baseSepolia";
} {
  if (chainId === 8453) {
    return {
      chainId: 8453,
      token: AGENT402_MAINNET_PINS.asset,
      chainName: "base",
    };
  }
  return {
    chainId: 84532,
    token: SEPOLIA_QUICKNODE_PINS.asset,
    chainName: "baseSepolia",
  };
}

export function createBaseSepoliaUsdcBalanceReader(input?: {
  readonly rpcUrl?: string;
  readonly transport?: Transport;
}): UsdcBalanceReader {
  const client = createPublicClient({
    chain: baseSepolia,
    transport: input?.transport ?? http(input?.rpcUrl ?? defaultSepoliaRpcUrl()),
  });
  return async ({ address }) => {
    const bal = await client.readContract({
      address: SEPOLIA_QUICKNODE_PINS.asset,
      abi: ERC20_BALANCE_ABI,
      functionName: "balanceOf",
      args: [address],
    });
    return bal;
  };
}

export function createBaseMainnetUsdcBalanceReader(input?: {
  readonly rpcUrl?: string;
  readonly transport?: Transport;
}): UsdcBalanceReader {
  const client = createPublicClient({
    chain: base,
    transport: input?.transport ?? http(input?.rpcUrl ?? defaultMainnetRpcUrl()),
  });
  return async ({ address }) => {
    const bal = await client.readContract({
      address: AGENT402_MAINNET_PINS.asset,
      abi: ERC20_BALANCE_ABI,
      functionName: "balanceOf",
      args: [address],
    });
    return bal;
  };
}

/**
 * Read session USDC on the session's own chain.
 * Chain 8453 reads official Base Mainnet USDC. Chain 84532 reads Base Sepolia USDC.
 * An injected reader supplies the number only; the returned token still follows the chain.
 */
export async function readSessionUsdcBalance(input: {
  readonly address: `0x${string}`;
  readonly reader?: UsdcBalanceReader;
  readonly chainId?: number;
}): Promise<{
  readonly mode: typeof MVP_SESSION_USDC_BALANCE_MODE;
  readonly token: `0x${string}`;
  readonly chainId: MvpSessionPins["chainId"];
  readonly address: `0x${string}`;
  readonly balanceAtomic: bigint;
}> {
  const target = usdcBalanceTarget(input.chainId);
  const reader =
    input.reader ??
    injectedReader ??
    (target.chainId === 8453
      ? createBaseMainnetUsdcBalanceReader()
      : createBaseSepoliaUsdcBalanceReader());
  const balanceAtomic = await reader({ address: input.address });
  return {
    mode: MVP_SESSION_USDC_BALANCE_MODE,
    token: target.token,
    chainId: target.chainId,
    address: input.address,
    balanceAtomic,
  };
}

/** Wait for eth_getTransactionReceipt via EIP-1193 (no auto-retry loop beyond polls). */
export async function waitForEip1193FundingReceipt(input: {
  readonly provider: {
    request(args: {
      readonly method: string;
      readonly params?: readonly unknown[];
    }): Promise<unknown>;
  };
  readonly txHash: string;
  readonly timeoutMs?: number;
  readonly pollMs?: number;
}): Promise<"success" | "reverted" | "pending"> {
  const timeoutMs = input.timeoutMs ?? 60_000;
  const pollMs = input.pollMs ?? 1_500;
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const receipt = (await input.provider.request({
      method: "eth_getTransactionReceipt",
      params: [input.txHash],
    })) as { status?: string } | null;
    if (receipt && typeof receipt === "object") {
      const status = receipt.status;
      if (status === "0x1" || status === "1") return "success";
      if (status === "0x0" || status === "0") return "reverted";
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return "pending";
}
