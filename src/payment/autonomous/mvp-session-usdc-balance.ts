/**
 * Read-only Base Sepolia USDC balanceOf for session funding verification.
 * No signing, no transfers. Injectable transport for offline unit tests.
 */

import { createPublicClient, http, type Transport } from "viem";
import { baseSepolia } from "viem/chains";
import { G1_BASE_SEPOLIA_USDC } from "./eip3009-demo-session-constants.ts";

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

function defaultRpcUrl(): string {
  return (
    process.env.BASE_SEPOLIA_RPC_URL?.trim() ||
    process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL?.trim() ||
    "https://sepolia.base.org"
  );
}

export function createBaseSepoliaUsdcBalanceReader(input?: {
  readonly rpcUrl?: string;
  readonly transport?: Transport;
}): UsdcBalanceReader {
  const client = createPublicClient({
    chain: baseSepolia,
    transport: input?.transport ?? http(input?.rpcUrl ?? defaultRpcUrl()),
  });
  return async ({ address }) => {
    const bal = await client.readContract({
      address: G1_BASE_SEPOLIA_USDC,
      abi: ERC20_BALANCE_ABI,
      functionName: "balanceOf",
      args: [address],
    });
    return bal;
  };
}

/**
 * Read session USDC balance. Uses injected test reader when set; otherwise
 * public Base Sepolia RPC (read-only).
 */
export async function readSessionUsdcBalance(input: {
  readonly address: `0x${string}`;
  readonly reader?: UsdcBalanceReader;
}): Promise<{
  readonly mode: typeof MVP_SESSION_USDC_BALANCE_MODE;
  readonly token: typeof G1_BASE_SEPOLIA_USDC;
  readonly chainId: 84532;
  readonly address: `0x${string}`;
  readonly balanceAtomic: bigint;
}> {
  const reader =
    input.reader ?? injectedReader ?? createBaseSepoliaUsdcBalanceReader();
  const balanceAtomic = await reader({ address: input.address });
  return {
    mode: MVP_SESSION_USDC_BALANCE_MODE,
    token: G1_BASE_SEPOLIA_USDC,
    chainId: 84532,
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
