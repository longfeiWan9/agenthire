/**
 * D15.3-C2 — Product types for ERC-7710 periodic permissions (local lab).
 * Serializable durable records; bigints as decimal strings.
 */

import type { Address, Hex } from "viem";
import type { Delegation } from "@metamask/smart-accounts-kit";

export const PERIODIC_PRODUCT_STORE_VERSION =
  "d153c2-periodic-product@1" as const;

export type PeriodicProductStatus =
  | "pending"
  | "active"
  | "revoked"
  | "expired"
  | "exhausted"
  | "unverified"
  | "replacement-failed";

export type SerializedDelegation = {
  readonly delegate: Address;
  readonly delegator: Address;
  readonly authority: Hex;
  readonly caveats: readonly {
    readonly enforcer: Address;
    readonly terms: Hex;
    readonly args: Hex;
  }[];
  readonly salt: Hex;
  readonly signature: Hex;
};

export type PeriodicProductPermissionRecord = {
  readonly id: string;
  readonly budgetKind: "periodic-erc7710-lab";
  readonly title: "Agent spending permission";
  readonly status: PeriodicProductStatus;
  readonly pendingConfirmation: boolean;
  readonly network: "eip155:31337";
  readonly chainId: 31337;
  readonly token: Address;
  readonly tokenDecimals: 6;
  readonly tokenLabel: "Mock USDC";
  readonly smartAccount: Address;
  readonly owner: Address;
  readonly delegate: Address;
  readonly facilitator: Address;
  readonly payTo: Address;
  readonly periodAmountAtomic: string;
  readonly periodDurationSeconds: number;
  readonly periodStartUnix: number;
  readonly perPaymentMaxAtomic: string;
  readonly expiresAtUnix: number;
  readonly parentDelegationHash: Hex | null;
  readonly permissionContext: Hex;
  readonly delegation: SerializedDelegation;
  readonly signatureValid: boolean;
  readonly locallyVerified: boolean;
  readonly onChainDisabled: boolean | null;
  readonly remainingAvailability: "verified" | "unavailable";
  readonly remainingAvailabilityReason: string | null;
  readonly spentInCurrentPeriodAtomic: string | null;
  readonly remainingAtomic: string | null;
  readonly currentPeriodStartUnix: number | null;
  readonly currentPeriodEndUnix: number | null;
  readonly lastVerifiedAtUnix: number | null;
  readonly createdAtUnix: number;
  readonly updatedAtUnix: number;
  readonly replacesId: string | null;
  readonly lastRevokeTxHash: Hex | null;
  readonly lastSettleTxHash: Hex | null;
  readonly note: string;
  readonly labOnly: true;
  readonly optionBActive: false;
  readonly browserWalletImplied: false;
};

export type PeriodicProductStore = {
  readonly version: typeof PERIODIC_PRODUCT_STORE_VERSION;
  readonly selectedPermissionId: string | null;
  readonly permissions: PeriodicProductPermissionRecord[];
  readonly updatedAtIso: string;
};

export function serializeDelegation(d: Delegation): SerializedDelegation {
  return {
    delegate: d.delegate as Address,
    delegator: d.delegator as Address,
    authority: d.authority as Hex,
    caveats: d.caveats.map((c) => ({
      enforcer: c.enforcer as Address,
      terms: c.terms as Hex,
      args: c.args as Hex,
    })),
    salt: d.salt as Hex,
    signature: d.signature as Hex,
  };
}

export function deserializeDelegation(
  d: SerializedDelegation,
): Delegation {
  return {
    delegate: d.delegate,
    delegator: d.delegator,
    authority: d.authority,
    caveats: d.caveats.map((c) => ({
      enforcer: c.enforcer,
      terms: c.terms,
      args: c.args,
    })),
    salt: d.salt,
    signature: d.signature,
  };
}

/** Active periodic permission with allowance left can fund a local hire. */
export function periodicPermissionCanFundHire(
  permission: PeriodicProductPermissionRecord | null | undefined,
): permission is PeriodicProductPermissionRecord {
  if (!permission) return false;
  if (permission.pendingConfirmation) return false;
  if (permission.status !== "active") return false;
  if (permission.remainingAvailability === "verified") {
    try {
      return BigInt(permission.remainingAtomic ?? "0") > 0n;
    } catch {
      return false;
    }
  }
  return true;
}

export function selectFundablePeriodicPermission(store: {
  readonly selectedPermissionId: string | null;
  readonly permissions: readonly PeriodicProductPermissionRecord[];
}): PeriodicProductPermissionRecord | null {
  const selected =
    store.permissions.find((p) => p.id === store.selectedPermissionId) ?? null;
  if (periodicPermissionCanFundHire(selected)) return selected;
  return store.permissions.find((p) => periodicPermissionCanFundHire(p)) ?? null;
}
