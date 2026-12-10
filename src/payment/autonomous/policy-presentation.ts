/**
 * D15.3-C1 — Typed spending-permission presentation model.
 * Atomic units internally. Distinguishes periodic vs lifetime-local-demo.
 * Never claims a wallet-global on-chain ceiling for per-parent limits.
 */

export const POLICY_PRESENTATION_VERSION = "d153c1-policy-presentation@1" as const;

export type BudgetKind =
  | "periodic"
  | "periodic-erc7710-lab"
  | "lifetime-local-demo"
  | "eip3009-session-operational";

export function isPeriodicBudgetKind(kind: BudgetKind): boolean {
  return kind === "periodic" || kind === "periodic-erc7710-lab";
}

export type UserFacingPermissionStatus =
  | "Active"
  | "Exhausted for current period"
  | "Expired"
  | "Revoked"
  | "Pending confirmation"
  | "Unavailable / unverified";

export type ManagedPermissionScope = {
  readonly smartAccountOrOwner: string;
  readonly network: string;
  readonly chainId: number;
  readonly token: string;
  readonly delegate: string;
  /** Inclusive scope key for overlap checks (period/caveat class). */
  readonly authorityClass: "erc7710-periodic-parent" | "local-demo-lifetime";
};

export type PeriodicBudgetTerms = {
  readonly kind: "periodic";
  readonly periodAmountAtomic: bigint;
  readonly periodDurationSeconds: number;
  readonly periodStartUnix: number;
  readonly perPaymentMaxAtomic: bigint;
  readonly expiresAtUnix: number;
};

export type LifetimeLocalDemoBudgetTerms = {
  readonly kind: "lifetime-local-demo";
  readonly lifetimeCeilingAtomic: bigint;
  readonly perPaymentMaxAtomic: bigint;
  readonly expiresAtUnix: number;
};

export type BudgetTerms = PeriodicBudgetTerms | LifetimeLocalDemoBudgetTerms;

export type AllowanceSnapshot =
  | {
      readonly availability: "verified";
      readonly spentAtomic: bigint;
      readonly remainingAtomic: bigint;
      readonly ceilingAtomic: bigint;
      readonly label: string;
    }
  | {
      readonly availability: "unavailable";
      readonly reason: string;
      readonly spentAtomic: bigint | null;
      readonly remainingAtomic: null;
      readonly ceilingAtomic: bigint | null;
      readonly label: string;
    };

const USDC_DECIMALS = 6n;
const USDC_SCALE = 10n ** USDC_DECIMALS;

export function formatUsdcAtomic(atomic: bigint): string {
  const neg = atomic < 0n;
  const v = neg ? -atomic : atomic;
  const whole = v / USDC_SCALE;
  const frac = (v % USDC_SCALE).toString().padStart(Number(USDC_DECIMALS), "0");
  return `${neg ? "-" : ""}${whole.toString()}.${frac}`;
}

export function parseUsdcHumanToAtomic(human: string): bigint | null {
  const trimmed = human.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(trimmed)) return null;
  const [w, f = ""] = trimmed.split(".");
  const frac = (f + "000000").slice(0, 6);
  try {
    return BigInt(w) * USDC_SCALE + BigInt(frac);
  } catch {
    return null;
  }
}

/** Period index for a unix timestamp (timezone-independent; UTC seconds). */
export function periodIndexAt(
  nowUnix: number,
  periodStartUnix: number,
  periodDurationSeconds: number,
): number {
  if (periodDurationSeconds <= 0) return 0;
  if (nowUnix < periodStartUnix) return -1;
  return Math.floor((nowUnix - periodStartUnix) / periodDurationSeconds);
}

export function periodWindowAt(
  nowUnix: number,
  periodStartUnix: number,
  periodDurationSeconds: number,
): { readonly startUnix: number; readonly endUnix: number; readonly index: number } {
  const index = periodIndexAt(nowUnix, periodStartUnix, periodDurationSeconds);
  if (index < 0) {
    return {
      startUnix: periodStartUnix,
      endUnix: periodStartUnix + periodDurationSeconds,
      index,
    };
  }
  const startUnix = periodStartUnix + index * periodDurationSeconds;
  return {
    startUnix,
    endUnix: startUnix + periodDurationSeconds,
    index,
  };
}

/**
 * Remaining allowance for a periodic permission in the current period.
 * Spent must be the amount spent *in this period* (not lifetime).
 */
export function remainingPeriodicAllowance(input: {
  readonly nowUnix: number;
  readonly periodStartUnix: number;
  readonly periodDurationSeconds: number;
  readonly periodAmountAtomic: bigint;
  readonly spentInCurrentPeriodAtomic: bigint;
  readonly expiresAtUnix: number;
  readonly revoked: boolean;
}): AllowanceSnapshot {
  if (input.revoked) {
    return {
      availability: "verified",
      spentAtomic: input.spentInCurrentPeriodAtomic,
      remainingAtomic: 0n,
      ceilingAtomic: input.periodAmountAtomic,
      label: "Revoked — no remaining delegated allowance",
    };
  }
  if (input.nowUnix >= input.expiresAtUnix) {
    return {
      availability: "verified",
      spentAtomic: input.spentInCurrentPeriodAtomic,
      remainingAtomic: 0n,
      ceilingAtomic: input.periodAmountAtomic,
      label: "Expired — no remaining delegated allowance",
    };
  }
  if (input.nowUnix < input.periodStartUnix) {
    return {
      availability: "verified",
      spentAtomic: 0n,
      remainingAtomic: input.periodAmountAtomic,
      ceilingAtomic: input.periodAmountAtomic,
      label: "Period not started — full period amount available at start",
    };
  }
  const remaining =
    input.periodAmountAtomic > input.spentInCurrentPeriodAtomic
      ? input.periodAmountAtomic - input.spentInCurrentPeriodAtomic
      : 0n;
  return {
    availability: "verified",
    spentAtomic: input.spentInCurrentPeriodAtomic,
    remainingAtomic: remaining,
    ceilingAtomic: input.periodAmountAtomic,
    label: "Current-period remaining (resets each period; unused does not roll over)",
  };
}

export function remainingLifetimeLocalDemoAllowance(input: {
  readonly nowUnix: number;
  readonly lifetimeCeilingAtomic: bigint;
  readonly spentAtomic: bigint;
  readonly expiresAtUnix: number;
  readonly revoked: boolean;
}): AllowanceSnapshot {
  if (input.revoked) {
    return {
      availability: "verified",
      spentAtomic: input.spentAtomic,
      remainingAtomic: 0n,
      ceilingAtomic: input.lifetimeCeilingAtomic,
      label: "Revoked — no remaining delegated allowance",
    };
  }
  if (input.nowUnix >= input.expiresAtUnix) {
    return {
      availability: "verified",
      spentAtomic: input.spentAtomic,
      remainingAtomic: 0n,
      ceilingAtomic: input.lifetimeCeilingAtomic,
      label: "Expired — no remaining delegated allowance",
    };
  }
  const remaining =
    input.lifetimeCeilingAtomic > input.spentAtomic
      ? input.lifetimeCeilingAtomic - input.spentAtomic
      : 0n;
  return {
    availability: "verified",
    spentAtomic: input.spentAtomic,
    remainingAtomic: remaining,
    ceilingAtomic: input.lifetimeCeilingAtomic,
    label: "Lifetime remaining (local demo manager — does not reset by period)",
  };
}

export function resolveUserFacingStatus(input: {
  readonly pendingConfirmation?: boolean;
  readonly revoked: boolean;
  readonly nowUnix: number;
  readonly expiresAtUnix: number;
  readonly remainingAtomic: bigint | null;
  readonly allowanceAvailability: AllowanceSnapshot["availability"];
  readonly budgetKind: BudgetKind;
}): UserFacingPermissionStatus {
  if (input.pendingConfirmation) return "Pending confirmation";
  if (input.revoked) return "Revoked";
  if (input.nowUnix >= input.expiresAtUnix) return "Expired";
  if (input.allowanceAvailability === "unavailable") {
    return "Unavailable / unverified";
  }
  if (input.remainingAtomic !== null && input.remainingAtomic <= 0n) {
    return "Exhausted for current period";
  }
  return "Active";
}

/** Map lifetime exhaustion to a clearer display string. */
export function displayStatusLabel(
  status: UserFacingPermissionStatus,
  budgetKind: BudgetKind,
  remainingAtomic: bigint | null,
): string {
  if (
    budgetKind === "lifetime-local-demo" &&
    status === "Active" &&
    remainingAtomic !== null &&
    remainingAtomic <= 0n
  ) {
    return "Exhausted";
  }
  if (
    budgetKind === "lifetime-local-demo" &&
    status === "Exhausted for current period"
  ) {
    return "Exhausted";
  }
  return status;
}

export function budgetKindLabel(kind: BudgetKind): string {
  if (isPeriodicBudgetKind(kind)) return "Periodic";
  return "Lifetime aggregate — Local demo";
}

export function ceilingMetricLabel(kind: BudgetKind): string {
  return isPeriodicBudgetKind(kind) ? "Max per period" : "Lifetime ceiling";
}

export function remainingMetricLabel(kind: BudgetKind): string {
  return isPeriodicBudgetKind(kind)
    ? "Remaining this period"
    : "Remaining lifetime allowance";
}

export function spentMetricLabel(kind: BudgetKind): string {
  return isPeriodicBudgetKind(kind) ? "Spent this period" : "Lifetime spent";
}

export function limitGuaranteeCopy(kind: BudgetKind): string {
  if (isPeriodicBudgetKind(kind)) {
    return "This permission caps delegated spending per period on-chain. It is not a wallet-global ceiling: a separate independent parent can add more delegated authority. Unused period allowance does not roll over. Your wallet/token balance is separate from this permission allowance.";
  }
  return "This local-demo permission uses a lifetime aggregate ceiling on the demo manager (not the MetaMask period enforcer). It is not a wallet-global MetaMask ceiling. Wallet/token balance is separate from this permission allowance.";
}

export function scopesOverlap(
  a: ManagedPermissionScope,
  b: ManagedPermissionScope,
): boolean {
  return (
    a.smartAccountOrOwner.toLowerCase() === b.smartAccountOrOwner.toLowerCase() &&
    a.network === b.network &&
    a.chainId === b.chainId &&
    a.token.toLowerCase() === b.token.toLowerCase() &&
    a.delegate.toLowerCase() === b.delegate.toLowerCase() &&
    a.authorityClass === b.authorityClass
  );
}
