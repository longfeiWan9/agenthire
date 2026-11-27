/**
 * D9.3-A A6 — Public payer designation + optional read-only balances.
 *
 * No private keys. If no address supplied → PAYER_DESIGNATION_PENDING.
 */

import { getAddress, isAddress, type Address } from "viem";
import { APPROVED_SEPOLIA_TEST_USDC } from "../../x402/challenge-types.ts";

export type PayerBalanceReader = {
  getBalance(args: { address: Address }): Promise<bigint>;
  readContract(args: {
    address: Address;
    abi: readonly unknown[];
    functionName: string;
    args?: readonly unknown[];
  }): Promise<unknown>;
};

export type PublicPayerAssessment =
  | {
      readonly status: "PAYER_DESIGNATION_PENDING";
      readonly address: null;
      readonly ethWei: null;
      readonly usdcAtomic: null;
      readonly notes: readonly string[];
    }
  | {
      readonly status: "DESIGNATED_PUBLIC";
      readonly address: `0x${string}`;
      readonly ethWei: string | null;
      readonly usdcAtomic: string | null;
      readonly notes: readonly string[];
    };

const erc20BalanceOfAbi = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

export async function assessPublicPayer(input: {
  readonly address?: string | null;
  readonly reader?: PayerBalanceReader | null;
  readonly usdcAddress?: `0x${string}`;
}): Promise<PublicPayerAssessment> {
  if (!input.address) {
    return {
      status: "PAYER_DESIGNATION_PENDING",
      address: null,
      ethWei: null,
      usdcAtomic: null,
      notes: ["No public payer address supplied to D9.3-A"],
    };
  }
  if (!isAddress(input.address)) {
    return {
      status: "PAYER_DESIGNATION_PENDING",
      address: null,
      ethWei: null,
      usdcAtomic: null,
      notes: [`Invalid payer address: ${input.address}`],
    };
  }
  const address = getAddress(input.address) as `0x${string}`;
  if (!input.reader) {
    return {
      status: "DESIGNATED_PUBLIC",
      address,
      ethWei: null,
      usdcAtomic: null,
      notes: ["Address designated; balance read deferred (no reader)"],
    };
  }
  const notes: string[] = [];
  let ethWei: string | null = null;
  let usdcAtomic: string | null = null;
  try {
    ethWei = (await input.reader.getBalance({ address })).toString();
  } catch (err) {
    notes.push(
      `ETH balance read failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  try {
    const raw = await input.reader.readContract({
      address: input.usdcAddress ?? APPROVED_SEPOLIA_TEST_USDC,
      abi: erc20BalanceOfAbi,
      functionName: "balanceOf",
      args: [address],
    });
    usdcAtomic = (raw as bigint).toString();
  } catch (err) {
    notes.push(
      `USDC balance read failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return {
    status: "DESIGNATED_PUBLIC",
    address,
    ethWei,
    usdcAtomic,
    notes,
  };
}
