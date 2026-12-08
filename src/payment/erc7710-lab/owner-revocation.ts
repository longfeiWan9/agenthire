/**
 * D15.3-B2 — Authentic owner-authorized delegation revocation.
 *
 * The Hybrid smart-account owner signs an ERC-4337 UserOperation that makes
 * the account call DelegationManager.disableDelegation. Gas is paid by the
 * owner EOA via EntryPoint.handleOps. No anvil impersonation, no state
 * overrides, no private-key substitution for the smart account.
 */

import type { Delegation } from "@metamask/smart-accounts-kit";
import { DelegationManager } from "@metamask/smart-accounts-kit/contracts";
import {
  type Hex,
  encodeFunctionData,
  parseAbi,
} from "viem";
import {
  entryPoint07Abi,
  toPackedUserOperation,
} from "viem/account-abstraction";
import type { LabEnvironmentHandles, ParentPermissionRecord } from "./types.ts";

const ENTRY_POINT_DEPOSIT_ABI = parseAbi([
  "function depositTo(address account) payable",
  "function balanceOf(address account) view returns (uint256)",
]);

export const OWNER_REVOCATION_MODE =
  "AUTHENTIC_OWNER_USEROP / ENTRYPOINT_HANDLE_OPS / NO_ANVIL_IMPERSONATION" as const;

async function ensureEntryPointDeposit(
  handles: LabEnvironmentHandles,
  amount: bigint = 10n ** 17n,
): Promise<void> {
  const balance = (await handles.publicClient.readContract({
    address: handles.environment.EntryPoint,
    abi: ENTRY_POINT_DEPOSIT_ABI,
    functionName: "balanceOf",
    args: [handles.smartAccountAddress],
  })) as bigint;
  if (balance >= amount) return;
  const data = encodeFunctionData({
    abi: ENTRY_POINT_DEPOSIT_ABI,
    functionName: "depositTo",
    args: [handles.smartAccountAddress],
  });
  const hash = await handles.ownerWallet.sendTransaction({
    to: handles.environment.EntryPoint,
    data,
    value: amount,
  });
  await handles.publicClient.waitForTransactionReceipt({ hash });
}

/**
 * Owner-authorized disable of a delegation (parent or leaf) via UserOp.
 * Calldata targets DelegationManager.disableDelegation; the smart account
 * is msg.sender on-chain (delegator), matching framework semantics.
 */
export async function revokeDelegationAsOwner(
  handles: LabEnvironmentHandles,
  delegation: Delegation,
): Promise<{
  readonly mode: typeof OWNER_REVOCATION_MODE;
  readonly txHash: Hex;
  readonly userOpSender: Hex;
  readonly target: Hex;
}> {
  await ensureEntryPointDeposit(handles);

  const disableData = DelegationManager.encode.disableDelegation({
    delegation,
  });
  const callData = await handles.smartAccount.encodeCalls([
    {
      to: handles.environment.DelegationManager,
      data: disableData,
      value: 0n,
    },
  ]);
  const nonce = await handles.smartAccount.getNonce();
  const userOperation = {
    sender: handles.smartAccountAddress,
    nonce,
    callData,
    callGasLimit: 800_000n,
    verificationGasLimit: 800_000n,
    preVerificationGas: 100_000n,
    maxFeePerGas: 1_000_000_000n,
    maxPriorityFeePerGas: 1_000_000_000n,
    signature: "0x" as Hex,
  };
  const signature = await handles.smartAccount.signUserOperation(userOperation);
  const packed = toPackedUserOperation({ ...userOperation, signature });

  const txHash = await handles.ownerWallet.writeContract({
    address: handles.environment.EntryPoint,
    abi: entryPoint07Abi,
    functionName: "handleOps",
    args: [[packed], handles.owner],
  });
  const receipt = await handles.publicClient.waitForTransactionReceipt({
    hash: txHash,
  });
  if (receipt.status !== "success") {
    throw new Error("Owner UserOp revocation transaction reverted");
  }

  return {
    mode: OWNER_REVOCATION_MODE,
    txHash,
    userOpSender: handles.smartAccountAddress,
    target: handles.environment.DelegationManager,
  };
}

export async function revokeParentPermissionAsOwner(
  handles: LabEnvironmentHandles,
  parent: ParentPermissionRecord,
): Promise<Hex> {
  const result = await revokeDelegationAsOwner(handles, parent.delegation);
  return result.txHash;
}

/**
 * Disable a single leaf delegation.
 * Leaf.delegator is the session/delegate EOA, so the authentic caller is that
 * EOA (not the smart-account owner UserOp). Parent disable remains owner UserOp.
 */
export async function revokeLeafPermissionAsDelegate(
  handles: LabEnvironmentHandles,
  leaf: Delegation,
): Promise<Hex> {
  const { createWalletClient, http } = await import("viem");
  const { foundry } = await import("viem/chains");
  const sessionWallet = createWalletClient({
    account: handles.delegateAccount,
    chain: foundry,
    transport: http(handles.rpcUrl),
  });
  const hash = await DelegationManager.execute.disableDelegation({
    client: sessionWallet,
    delegationManagerAddress: handles.environment.DelegationManager,
    delegation: leaf,
  });
  await handles.publicClient.waitForTransactionReceipt({ hash });
  return hash;
}

/** @deprecated Prefer revokeLeafPermissionAsDelegate for leaf.delegator=session. */
export async function revokeLeafPermissionAsOwner(
  handles: LabEnvironmentHandles,
  leaf: Delegation,
): Promise<Hex> {
  return revokeLeafPermissionAsDelegate(handles, leaf);
}
