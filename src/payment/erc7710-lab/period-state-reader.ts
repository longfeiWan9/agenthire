/**
 * D15.3-C2 — Read adapter for ERC20PeriodTransferEnforcer spending state.
 * Uses framework view helpers + periodicAllowances. bigint only; no floats.
 * LOCALLY DEMONSTRATED against Anvil lab environment.
 */

import { getErc20PeriodTransferEnforcerAvailableAmount } from "@metamask/smart-accounts-kit/actions";
import { hashDelegation } from "@metamask/smart-accounts-kit/utils";
import {
  type Address,
  type Hex,
  getAddress,
  parseAbi,
} from "viem";
import type { LabEnvironmentHandles, ParentPermissionRecord } from "./types.ts";

const DISABLED_ABI = parseAbi([
  "function disabledDelegations(bytes32 delegationHash) view returns (bool)",
]);

const PERIOD_ENFORCER_VIEW_ABI = parseAbi([
  "function periodicAllowances(address delegationManager, bytes32 delegationHash) view returns (uint256 periodAmount, uint256 periodDuration, uint256 startDate, uint256 lastTransferPeriod, uint256 transferredInCurrentPeriod)",
]);

export type PeriodAllowanceRead =
  | {
      readonly availability: "verified";
      readonly parentDelegationHash: Hex;
      readonly token: Address;
      readonly periodAmountAtomic: bigint;
      readonly periodDurationSeconds: number;
      readonly periodStartUnix: number;
      readonly currentPeriodIndex: number;
      readonly currentPeriodStartUnix: number;
      readonly currentPeriodEndUnix: number;
      readonly spentInCurrentPeriodAtomic: bigint;
      readonly remainingAtomic: bigint;
      readonly isNewPeriod: boolean;
      readonly expiresAtUnix: number;
      readonly disabled: boolean;
      readonly enforcer: Address;
      readonly readAtUnix: number;
    }
  | {
      readonly availability: "unavailable";
      readonly reason: string;
      readonly parentDelegationHash: Hex | null;
      readonly remainingAtomic: null;
      readonly spentInCurrentPeriodAtomic: null;
      readonly readAtUnix: number;
    };

function periodWindowFromIndex(
  startDate: number,
  periodDuration: number,
  currentPeriodIndex: number,
): { startUnix: number; endUnix: number } {
  // Enforcer period index is 1-based once transfers have occurred in a window;
  // getAvailableAmount.currentPeriod matches enforcer semantics. For display,
  // period N covers [start + (N-1)*duration, start + N*duration).
  const index = currentPeriodIndex <= 0 ? 1 : currentPeriodIndex;
  const startUnix = startDate + (index - 1) * periodDuration;
  return {
    startUnix,
    endUnix: startUnix + periodDuration,
  };
}

export async function readPeriodicParentAllowance(
  handles: LabEnvironmentHandles,
  parent: ParentPermissionRecord,
): Promise<PeriodAllowanceRead> {
  const readAtUnix = Math.floor(Date.now() / 1000);
  let delegationHash: Hex;
  try {
    delegationHash = hashDelegation(parent.delegation) as Hex;
  } catch (err) {
    return {
      availability: "unavailable",
      reason: `Could not hash parent delegation: ${err instanceof Error ? err.message : String(err)}`,
      parentDelegationHash: null,
      remainingAtomic: null,
      spentInCurrentPeriodAtomic: null,
      readAtUnix,
    };
  }

  const enforcer = getAddress(
    handles.environment.caveatEnforcers.ERC20PeriodTransferEnforcer,
  );

  try {
    const disabled = (await handles.publicClient.readContract({
      address: handles.environment.DelegationManager,
      abi: DISABLED_ABI,
      functionName: "disabledDelegations",
      args: [delegationHash],
    })) as boolean;

    const available = await getErc20PeriodTransferEnforcerAvailableAmount(
      handles.publicClient,
      handles.environment,
      { delegation: parent.delegation },
    );

    const allowanceRow = (await handles.publicClient.readContract({
      address: enforcer,
      abi: PERIOD_ENFORCER_VIEW_ABI,
      functionName: "periodicAllowances",
      args: [handles.environment.DelegationManager, delegationHash],
    })) as readonly [bigint, bigint, bigint, bigint, bigint];

    const [
      storedPeriodAmount,
      storedPeriodDuration,
      storedStartDate,
      lastTransferPeriod,
      transferredInCurrentPeriod,
    ] = allowanceRow;

    // Terms from the signed parent are authoritative for ceiling/duration/start
    // when the storage row is still zero (never transferred).
    const periodAmount =
      storedPeriodAmount > 0n ? storedPeriodAmount : parent.periodAmount;
    const periodDuration =
      storedPeriodDuration > 0n
        ? Number(storedPeriodDuration)
        : parent.periodDuration;
    const startDate =
      storedStartDate > 0n ? Number(storedStartDate) : parent.startDate;

    const currentPeriodIndex = Number(
      available.currentPeriod > 0n
        ? available.currentPeriod
        : lastTransferPeriod > 0n
          ? lastTransferPeriod
          : 1n,
    );

    // When isNewPeriod, transferred storage may still reflect the prior period
    // until the next transfer; availableAmount is the verified remaining.
    const remaining = available.availableAmount;
    const spent =
      available.isNewPeriod || remaining >= periodAmount
        ? 0n
        : periodAmount > remaining
          ? periodAmount - remaining
          : 0n;

    // Prefer enforcer-transferred when same period and not a fresh window.
    const spentInCurrentPeriod =
      !available.isNewPeriod &&
      lastTransferPeriod === available.currentPeriod &&
      transferredInCurrentPeriod > 0n
        ? transferredInCurrentPeriod
        : spent;

    const window = periodWindowFromIndex(
      startDate,
      periodDuration,
      currentPeriodIndex,
    );

    return {
      availability: "verified",
      parentDelegationHash: delegationHash,
      token: getAddress(parent.token),
      periodAmountAtomic: periodAmount,
      periodDurationSeconds: periodDuration,
      periodStartUnix: startDate,
      currentPeriodIndex,
      currentPeriodStartUnix: window.startUnix,
      currentPeriodEndUnix: window.endUnix,
      spentInCurrentPeriodAtomic: spentInCurrentPeriod,
      remainingAtomic: remaining,
      isNewPeriod: available.isNewPeriod,
      expiresAtUnix: parent.beforeThreshold,
      disabled,
      enforcer,
      readAtUnix,
    };
  } catch (err) {
    return {
      availability: "unavailable",
      reason: `Period enforcer read failed: ${err instanceof Error ? err.message : String(err)}`,
      parentDelegationHash: delegationHash,
      remainingAtomic: null,
      spentInCurrentPeriodAtomic: null,
      readAtUnix,
    };
  }
}

export function verifyOwnerSignatureShape(parent: ParentPermissionRecord): {
  readonly signaturePresent: boolean;
  readonly signatureLooksValid: boolean;
} {
  const sig = parent.delegation.signature;
  const signaturePresent = typeof sig === "string" && sig.startsWith("0x") && sig.length > 4;
  return {
    signaturePresent,
    // Local lab: presence of a non-empty ECDSA-length signature after
    // smartAccount.signDelegation. Full on-chain ecrecover is not required for
    // off-chain-only parent storage; redeem will fail if invalid.
    signatureLooksValid: Boolean(
      signaturePresent && (sig as string).length >= 130,
    ),
  };
}
