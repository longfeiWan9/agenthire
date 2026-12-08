/**
 * D15.3-B1/B2 — Parent permission construction + authentic owner revocation.
 *
 * Documented MetaMask path: ERC-20 periodic parent (maps to ERC-7715
 * `erc20-token-periodic` / ERC20PeriodTransferEnforcer) from the Hybrid SA to
 * a constrained session delegate. Fresh leaf redelegations chain under this
 * same parent — they cannot escape the shared periodAmount ceiling.
 *
 * D15.3-B2: revocation uses owner-signed UserOp → EntryPoint.handleOps →
 * DelegationManager.disableDelegation (no anvil impersonation).
 */

import {
  CaveatType,
  createDelegation,
  type Delegation,
} from "@metamask/smart-accounts-kit";
import {
  encodeDelegations,
  generateSalt,
} from "@metamask/smart-accounts-kit/utils";
import { type Address, type Hex, getAddress } from "viem";
import { foundry } from "viem/chains";
import {
  LAB_AGGREGATE_CEILING_ATOMIC,
  LAB_PARENT_TTL_SECONDS,
  LAB_PERIOD_DURATION_SECONDS,
} from "./constants.ts";
import { revokeParentPermissionAsOwner } from "./owner-revocation.ts";
import type { LabEnvironmentHandles, ParentPermissionRecord } from "./types.ts";

export async function createPeriodicParentPermission(
  handles: LabEnvironmentHandles,
  input?: {
    readonly periodAmount?: bigint;
    readonly periodDuration?: number;
    readonly ttlSeconds?: number;
    readonly startDate?: number;
    readonly delegate?: Address;
    readonly salt?: Hex;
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
  // Explicit unique salt so independent parents never share a delegation hash.
  const salt = input?.salt ?? generateSalt();

  const unsigned = createDelegation({
    environment: handles.environment,
    from: handles.smartAccountAddress,
    to: delegate,
    salt,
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
 * Authentic owner-authorized parent revocation (D15.3-B2).
 * Replaces B1 anvil impersonation path.
 */
export async function revokeParentPermission(
  handles: LabEnvironmentHandles,
  parent: ParentPermissionRecord,
): Promise<Hex> {
  return revokeParentPermissionAsOwner(handles, parent);
}
