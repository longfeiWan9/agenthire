/**
 * D15.3-D4B — Resolve which local-demo funder will settle an autonomous hire.
 * Prefer a selected/fundable periodic ERC-7710 parent over a legacy lifetime
 * policy when both are usable, so Spending Policies selection is respected.
 */

import type { SpendingPolicyView } from "./types.ts";
import {
  periodicPermissionCanFundHire,
  selectFundablePeriodicPermission,
  type PeriodicProductPermissionRecord,
  type PeriodicProductStore,
} from "./periodic-product-types.ts";

export type AutonomousLocalFunder =
  | {
      readonly kind: "periodic-erc7710-lab";
      readonly permission: PeriodicProductPermissionRecord;
      readonly label: string;
    }
  | {
      readonly kind: "lifetime-local-demo";
      readonly policy: SpendingPolicyView;
      readonly label: string;
    }
  | {
      readonly kind: "none";
      readonly label: string;
    };

export function legacyLifetimePolicyUsable(
  policy: SpendingPolicyView | null | undefined,
): boolean {
  if (!policy?.active) return false;
  try {
    return BigInt(policy.remainingAtomic || "0") > 0n;
  } catch {
    return false;
  }
}

/**
 * Prefer selected fundable periodic permission over lifetime local demo.
 * Falls back to lifetime, then any other fundable periodic.
 */
export function resolveAutonomousLocalFunder(input: {
  readonly lifetimePolicy: SpendingPolicyView | null | undefined;
  readonly periodicStore: PeriodicProductStore | {
    readonly selectedPermissionId: string | null;
    readonly permissions: readonly PeriodicProductPermissionRecord[];
  };
}): AutonomousLocalFunder {
  const selected =
    input.periodicStore.permissions.find(
      (p) => p.id === input.periodicStore.selectedPermissionId,
    ) ?? null;
  if (periodicPermissionCanFundHire(selected)) {
    return {
      kind: "periodic-erc7710-lab",
      permission: selected,
      label:
        "Selected periodic ERC-7710 lab permission (local Anvil — not BaseScan)",
    };
  }

  if (legacyLifetimePolicyUsable(input.lifetimePolicy)) {
    return {
      kind: "lifetime-local-demo",
      policy: input.lifetimePolicy!,
      label: "Lifetime aggregate local-demo policy (Anvil — not MetaMask parent)",
    };
  }

  const anyPeriodic = selectFundablePeriodicPermission(input.periodicStore);
  if (anyPeriodic) {
    return {
      kind: "periodic-erc7710-lab",
      permission: anyPeriodic,
      label:
        "Periodic ERC-7710 lab permission (local Anvil — not BaseScan)",
    };
  }

  return {
    kind: "none",
    label: "No usable local spending policy or periodic permission",
  };
}
