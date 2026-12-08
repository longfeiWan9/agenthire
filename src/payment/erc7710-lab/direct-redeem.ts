/**
 * D15.3-B2 — Direct on-chain redeem helpers that bypass AgentHire app guards.
 *
 * Builds signed delegation chains and calls DelegationManager.redeemDelegations
 * directly so failures can be attributed to specific caveat enforcers.
 */

import {
  createExecution,
  ExecutionMode,
  type Delegation,
} from "@metamask/smart-accounts-kit";
import { createx402DelegationProvider } from "@metamask/smart-accounts-kit/experimental";
import { DelegationManager } from "@metamask/smart-accounts-kit/contracts";
import { decodeDelegations } from "@metamask/smart-accounts-kit/utils";
import {
  type Address,
  type Hex,
  encodeFunctionData,
  getAddress,
  parseAbi,
} from "viem";
import type { Account } from "viem";
import { LAB_LEAF_EXPIRY_SECONDS } from "./constants.ts";
import type {
  LabEnvironmentHandles,
  LabSettleResult,
  ParentPermissionRecord,
} from "./types.ts";

const TRANSFER_ABI = parseAbi([
  "function transfer(address to, uint256 amount) returns (bool)",
]);

export function asErrorMessage(error: unknown): string {
  if (!error || typeof error !== "object") return String(error);
  const e = error as {
    shortMessage?: string;
    message?: string;
    cause?: { shortMessage?: string; message?: string };
  };
  return (
    e.shortMessage ||
    e.cause?.shortMessage ||
    e.message ||
    e.cause?.message ||
    String(error)
  );
}

export async function directRedeemTransfer(input: {
  readonly handles: LabEnvironmentHandles;
  readonly permissionContext: Hex;
  readonly token: Address;
  readonly payTo: Address;
  readonly amount: bigint;
  readonly redeemerWallet?: LabEnvironmentHandles["facilitatorWallet"];
}): Promise<LabSettleResult> {
  const wallet = input.redeemerWallet ?? input.handles.facilitatorWallet;
  const callData = encodeFunctionData({
    abi: TRANSFER_ABI,
    functionName: "transfer",
    args: [getAddress(input.payTo), input.amount],
  });
  const execution = createExecution({
    target: getAddress(input.token),
    value: 0n,
    callData,
  });
  const enforcingContracts = [
    "DelegationManager.redeemDelegations",
    "ERC20PeriodTransferEnforcer",
    "ERC20TransferAmountEnforcer",
    "AllowedCalldataEnforcer",
    "RedeemerEnforcer",
    "TimestampEnforcer",
  ] as const;

  try {
    const hash = await DelegationManager.execute.redeemDelegations({
      client: wallet,
      delegationManagerAddress: input.handles.environment.DelegationManager,
      delegations: [decodeDelegations(input.permissionContext)],
      modes: [ExecutionMode.SingleDefault],
      executions: [[execution]],
    });
    const receipt = await input.handles.publicClient.waitForTransactionReceipt({
      hash,
    });
    if (receipt.status !== "success") {
      return {
        ok: false,
        settled: false,
        reason: "SETTLEMENT_TX_REVERTED",
        txHash: hash,
        liveFacilitator: false,
        enforcingContracts,
      };
    }
    return {
      ok: true,
      settled: true,
      txHash: hash as Hex,
      amount: input.amount,
      payToBalanceAfter: 0n,
      liveFacilitator: false,
      enforcingContracts,
    };
  } catch (error) {
    return {
      ok: false,
      settled: false,
      reason: "REDEEM_REVERTED",
      txHash: null,
      liveFacilitator: false,
      enforcingContracts,
      revertMessage: asErrorMessage(error),
    };
  }
}

export async function buildLeafUnderParent(input: {
  readonly handles: LabEnvironmentHandles;
  readonly parent: ParentPermissionRecord;
  readonly amount: bigint;
  readonly asset?: Address;
  readonly payTo?: Address;
  readonly expirySeconds?: number;
  readonly redeemers?: readonly Address[];
  readonly sessionAccount?: Account;
  readonly salt?: Hex;
}): Promise<{
  readonly permissionContext: Hex;
  readonly leaf: Delegation;
  readonly rootDelegator: Address;
}> {
  const session = input.sessionAccount ?? input.handles.delegateAccount;
  const asset = getAddress(input.asset ?? input.handles.token);
  const payTo = getAddress(input.payTo ?? input.handles.payTo);
  const redeemers = (input.redeemers ?? [input.handles.facilitator]).map((a) =>
    getAddress(a),
  );

  const provider = createx402DelegationProvider({
    account: session,
    environment: input.handles.environment,
    parentPermissionContext: input.parent.permissionContext,
    expirySeconds: input.expirySeconds ?? LAB_LEAF_EXPIRY_SECONDS,
    redeemers: { addresses: redeemers, requireRedeemers: true },
    ...(input.salt ? { salt: input.salt } : {}),
  });

  const payload = await provider({
    scheme: "exact",
    network: "eip155:31337",
    asset,
    amount: String(input.amount),
    payTo,
    maxTimeoutSeconds: 60,
    extra: {
      assetTransferMethod: "erc7710",
      facilitatorAddresses: redeemers,
    },
  });

  const chain = decodeDelegations(payload.permissionContext);
  return {
    permissionContext: payload.permissionContext,
    leaf: chain[0]!,
    rootDelegator: getAddress(payload.delegator),
  };
}
