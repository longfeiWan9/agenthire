/**
 * D15.3-B1 — Local facilitator / redemption harness.
 *
 * Settles Exact ERC-7710 payloads by calling MetaMask DelegationManager
 * `redeemDelegations` on the local Anvil chain. Not a public facilitator.
 */

import {
  createExecution,
  ExecutionMode,
} from "@metamask/smart-accounts-kit";
import { DelegationManager } from "@metamask/smart-accounts-kit/contracts";
import { decodeDelegations } from "@metamask/smart-accounts-kit/utils";
import {
  type Address,
  type Hex,
  encodeFunctionData,
  getAddress,
  parseAbi,
} from "viem";
import { readTokenBalance } from "./local-environment.ts";
import type {
  LabEnvironmentHandles,
  LabPaymentPayload,
  LabPaymentRequirements,
  LabSettleResult,
} from "./types.ts";

const TRANSFER_ABI = parseAbi([
  "function transfer(address to, uint256 amount) returns (bool)",
]);

function asErrorMessage(error: unknown): string {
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

export async function verifyLabPayment(input: {
  readonly handles: LabEnvironmentHandles;
  readonly requirements: LabPaymentRequirements;
  readonly payment: LabPaymentPayload;
}): Promise<
  | { readonly ok: true; readonly simulated: true }
  | { readonly ok: false; readonly reason: string; readonly simulated: true }
> {
  const { handles, requirements, payment } = input;
  if (payment.accepted.extra.assetTransferMethod !== "erc7710") {
    return {
      ok: false,
      reason: "UNSUPPORTED_ASSET_TRANSFER_METHOD",
      simulated: true,
    };
  }
  if (getAddress(payment.payload.delegator) !== handles.smartAccountAddress) {
    return { ok: false, reason: "UNEXPECTED_DELEGATOR", simulated: true };
  }
  if (
    getAddress(payment.payload.delegationManager) !==
    getAddress(handles.environment.DelegationManager)
  ) {
    return {
      ok: false,
      reason: "UNEXPECTED_DELEGATION_MANAGER",
      simulated: true,
    };
  }
  // Asset/payTo mismatches are left to on-chain enforcers
  // (ERC20PeriodTransferEnforcer / AllowedCalldataEnforcer). Structural
  // verify only checks payload shape + delegation manager identity.
  try {
    decodeDelegations(payment.payload.permissionContext);
  } catch {
    return {
      ok: false,
      reason: "INVALID_PERMISSION_CONTEXT",
      simulated: true,
    };
  }
  return { ok: true, simulated: true };
}

export async function settleLabPayment(input: {
  readonly handles: LabEnvironmentHandles;
  readonly requirements: LabPaymentRequirements;
  readonly payment: LabPaymentPayload;
  readonly redeemerWallet?: LabEnvironmentHandles["facilitatorWallet"];
}): Promise<LabSettleResult> {
  const { handles, requirements, payment } = input;
  const amount = BigInt(requirements.amount);
  const payTo = getAddress(requirements.payTo) as Address;
  const token = getAddress(requirements.asset) as Address;
  const wallet = input.redeemerWallet ?? handles.facilitatorWallet;

  const callData = encodeFunctionData({
    abi: TRANSFER_ABI,
    functionName: "transfer",
    args: [payTo, amount],
  });
  const execution = createExecution({
    target: token,
    value: 0n,
    callData,
  });

  const enforcingContracts = [
    "DelegationManager.redeemDelegations",
    "ERC20PeriodTransferEnforcer (parent)",
    "ERC20TransferAmountEnforcer (leaf scope)",
    "AllowedCalldataEnforcer (payee)",
    "RedeemerEnforcer",
    "TimestampEnforcer",
  ] as const;

  try {
    const hash = await DelegationManager.execute.redeemDelegations({
      client: wallet,
      delegationManagerAddress: handles.environment.DelegationManager,
      delegations: [decodeDelegations(payment.payload.permissionContext)],
      modes: [ExecutionMode.SingleDefault],
      executions: [[execution]],
    });
    const receipt = await handles.publicClient.waitForTransactionReceipt({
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
    const payToBalanceAfter = await readTokenBalance(handles, payTo);
    return {
      ok: true,
      settled: true,
      txHash: hash as Hex,
      amount,
      payToBalanceAfter,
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
