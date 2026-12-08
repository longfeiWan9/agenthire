/**
 * D15.3-B1 — Parent permission construction.
 *
 * Documented MetaMask path: ERC-20 periodic parent (maps to ERC-7715
 * `erc20-token-periodic` / ERC20PeriodTransferEnforcer) from the Hybrid SA to
 * a constrained session delegate. Fresh leaf redelegations chain under this
 * same parent — they cannot escape the shared periodAmount ceiling.
 */

import {
  CaveatType,
  createDelegation,
  type Delegation,
} from "@metamask/smart-accounts-kit";
import { DelegationManager } from "@metamask/smart-accounts-kit/contracts";
import { encodeDelegations } from "@metamask/smart-accounts-kit/utils";
import { type Address, type Hex, getAddress } from "viem";
import { foundry } from "viem/chains";
import {
  LAB_AGGREGATE_CEILING_ATOMIC,
  LAB_PARENT_TTL_SECONDS,
  LAB_PERIOD_DURATION_SECONDS,
} from "./constants.ts";
import type { LabEnvironmentHandles, ParentPermissionRecord } from "./types.ts";

export async function createPeriodicParentPermission(
  handles: LabEnvironmentHandles,
  input?: {
    readonly periodAmount?: bigint;
    readonly periodDuration?: number;
    readonly ttlSeconds?: number;
    readonly startDate?: number;
    readonly delegate?: Address;
  },
): Promise<ParentPermissionRecord> {
  const now = Math.floor(Date.now() / 1000);
  const startDate = input?.startDate ?? now - 10;
  const periodAmount = input?.periodAmount ?? LAB_AGGREGATE_CEILING_ATOMIC;
  const periodDuration =
    input?.periodDuration ?? LAB_PERIOD_DURATION_SECONDS;
  const ttlSeconds = input?.ttlSeconds ?? LAB_PARENT_TTL_SECONDS;
  const beforeThreshold = now + ttlSeconds;
  const delegate = getAddress(input?.delegate ?? handles.delegate);

  const unsigned = createDelegation({
    environment: handles.environment,
    from: handles.smartAccountAddress,
    to: delegate,
    scope: {
      type: CaveatType.Erc20PeriodTransfer,
      tokenAddress: handles.token,
      periodAmount,
      periodDuration,
      startDate,
    },
    caveats: [
      {
        type: CaveatType.Timestamp,
        afterThreshold: 0,
        beforeThreshold,
      },
    ],
  });

  const signature = await handles.smartAccount.signDelegation({
    delegation: unsigned,
    chainId: foundry.id,
  });
  const delegation: Delegation = { ...unsigned, signature };
  const permissionContext = encodeDelegations([delegation]);

  return {
    kind: "erc20-period-transfer-parent",
    enforcer: "ERC20PeriodTransferEnforcer",
    token: handles.token,
    periodAmount,
    periodDuration,
    startDate,
    beforeThreshold,
    delegate,
    delegation,
    permissionContext,
    spentAtomic: 0n,
  };
}

/**
 * Disable (revoke) the parent delegation on-chain via DelegationManager.
 * Lab tooling: anvil-impersonates the smart account as msg.sender (delegator).
 */
export async function revokeParentPermission(
  handles: LabEnvironmentHandles,
  parent: ParentPermissionRecord,
): Promise<Hex> {
  const testClient = handles.publicClient as unknown as {
    request: (args: {
      method: string;
      params?: unknown[];
    }) => Promise<unknown>;
  };

  await testClient.request({
    method: "anvil_impersonateAccount",
    params: [handles.smartAccountAddress],
  });
  await testClient.request({
    method: "anvil_setBalance",
    params: [handles.smartAccountAddress, "0x56BC75E2D63100000"],
  });

  try {
    const { createWalletClient, http } = await import("viem");
    const impersonated = createWalletClient({
      account: handles.smartAccountAddress,
      chain: foundry,
      transport: http(handles.rpcUrl),
    });
    const hash = await DelegationManager.execute.disableDelegation({
      client: impersonated,
      delegationManagerAddress: handles.environment.DelegationManager,
      delegation: parent.delegation,
    });
    await handles.publicClient.waitForTransactionReceipt({ hash });
    return hash;
  } finally {
    await testClient.request({
      method: "anvil_stopImpersonatingAccount",
      params: [handles.smartAccountAddress],
    });
  }
}
