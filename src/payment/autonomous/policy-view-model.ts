/**
 * D15.3-C1 — Present a SpendingPolicyView with truthful semantics labels.
 * Local demo manager = lifetime-local-demo (not MetaMask periodic).
 */

import type { SpendingPolicyView } from "./types.ts";
import {
  budgetKindLabel,
  ceilingMetricLabel,
  displayStatusLabel,
  formatUsdcAtomic,
  isPeriodicBudgetKind,
  limitGuaranteeCopy,
  remainingLifetimeLocalDemoAllowance,
  remainingMetricLabel,
  remainingPeriodicAllowance,
  resolveUserFacingStatus,
  spentMetricLabel,
  type AllowanceSnapshot,
  type BudgetKind,
  type UserFacingPermissionStatus,
} from "./policy-presentation.ts";

export type PresentedSpendingPolicy = {
  readonly policy: SpendingPolicyView;
  readonly budgetKind: BudgetKind;
  readonly budgetKindLabel: string;
  readonly status: UserFacingPermissionStatus;
  readonly statusLabel: string;
  readonly allowance: AllowanceSnapshot;
  readonly ceilingLabel: string;
  readonly remainingLabel: string;
  readonly spentLabel: string;
  readonly ceilingDisplay: string;
  readonly remainingDisplay: string;
  readonly spentDisplay: string;
  readonly perPaymentDisplay: string;
  readonly guaranteeCopy: string;
  readonly networkLabel: string;
  readonly tokenLabel: string;
  readonly permissionName: string;
  readonly pendingConfirmation: boolean;
  readonly walletBalanceSeparateNote: string;
};

export function enrichLocalDemoPolicyView(
  policy: SpendingPolicyView,
  opts?: { readonly pendingConfirmation?: boolean; readonly nowUnix?: number },
): SpendingPolicyView {
  const nowUnix = opts?.nowUnix ?? Math.floor(Date.now() / 1000);
  const pending = opts?.pendingConfirmation ?? false;
  const revoked = !policy.active;
  const spent = BigInt(policy.spentAtomic || "0");
  const ceiling = BigInt(policy.aggregateCeilingAtomic || "0");
  const allowance = remainingLifetimeLocalDemoAllowance({
    nowUnix,
    lifetimeCeilingAtomic: ceiling,
    spentAtomic: spent,
    expiresAtUnix: policy.expiresAt,
    revoked,
  });
  const status = resolveUserFacingStatus({
    pendingConfirmation: pending,
    revoked,
    nowUnix,
    expiresAtUnix: policy.expiresAt,
    remainingAtomic: allowance.remainingAtomic,
    allowanceAvailability: allowance.availability,
    budgetKind: "lifetime-local-demo",
  });
  return {
    ...policy,
    budgetKind: "lifetime-local-demo",
    presentationStatus: displayStatusLabel(
      status,
      "lifetime-local-demo",
      allowance.remainingAtomic,
    ),
    pendingConfirmation: pending,
    periodDurationSeconds: null,
    periodAmountAtomic: null,
    spentInCurrentPeriodAtomic: null,
    remainingAvailability: allowance.availability,
    remainingAvailabilityReason:
      allowance.availability === "unavailable" ? allowance.reason : null,
  };
}

export function presentSpendingPolicy(
  policy: SpendingPolicyView,
  opts?: {
    readonly nowUnix?: number;
    readonly pendingConfirmation?: boolean;
    readonly walletBalanceAtomic?: string | null;
  },
): PresentedSpendingPolicy {
  const nowUnix = opts?.nowUnix ?? Math.floor(Date.now() / 1000);
  const pending =
    opts?.pendingConfirmation ?? policy.pendingConfirmation ?? false;
  const budgetKind: BudgetKind =
    policy.budgetKind ?? "lifetime-local-demo";
  const revoked = !policy.active;

  let allowance: AllowanceSnapshot;
  if (isPeriodicBudgetKind(budgetKind)) {
    const periodAmount = BigInt(
      policy.periodAmountAtomic ?? policy.aggregateCeilingAtomic ?? "0",
    );
    const spentPeriod = BigInt(
      policy.spentInCurrentPeriodAtomic ?? policy.spentAtomic ?? "0",
    );
    const periodStart =
      policy.periodStartUnix ?? policy.expiresAt - (policy.periodDurationSeconds ?? 0);
    if (
      policy.remainingAvailability === "unavailable" ||
      !policy.periodDurationSeconds ||
      policy.periodDurationSeconds <= 0
    ) {
      allowance = {
        availability: "unavailable",
        reason:
          policy.remainingAvailabilityReason ??
          "Current-period remaining cannot be verified from contract state in this view.",
        spentAtomic: spentPeriod,
        remainingAtomic: null,
        ceilingAtomic: periodAmount,
        label: "Unavailable / unverified remaining allowance",
      };
    } else {
      allowance = remainingPeriodicAllowance({
        nowUnix,
        periodStartUnix: periodStart,
        periodDurationSeconds: policy.periodDurationSeconds,
        periodAmountAtomic: periodAmount,
        spentInCurrentPeriodAtomic: spentPeriod,
        expiresAtUnix: policy.expiresAt,
        revoked,
      });
    }
  } else {
    allowance = remainingLifetimeLocalDemoAllowance({
      nowUnix,
      lifetimeCeilingAtomic: BigInt(policy.aggregateCeilingAtomic || "0"),
      spentAtomic: BigInt(policy.spentAtomic || "0"),
      expiresAtUnix: policy.expiresAt,
      revoked,
    });
  }

  const status = resolveUserFacingStatus({
    pendingConfirmation: pending,
    revoked,
    nowUnix,
    expiresAtUnix: policy.expiresAt,
    remainingAtomic: allowance.remainingAtomic,
    allowanceAvailability: allowance.availability,
    budgetKind,
  });
  const statusLabel = displayStatusLabel(
    status,
    budgetKind,
    allowance.remainingAtomic,
  );

  const remainingDisplay =
    allowance.availability === "unavailable"
      ? "Unavailable"
      : formatUsdcAtomic(allowance.remainingAtomic);
  const spentDisplay = formatUsdcAtomic(
    allowance.spentAtomic ?? BigInt(policy.spentAtomic || "0"),
  );
  const ceilingDisplay = formatUsdcAtomic(
    allowance.ceilingAtomic ?? BigInt(policy.aggregateCeilingAtomic || "0"),
  );

  return {
    policy,
    budgetKind,
    budgetKindLabel: budgetKindLabel(budgetKind),
    status,
    statusLabel,
    allowance,
    ceilingLabel: ceilingMetricLabel(budgetKind),
    remainingLabel: remainingMetricLabel(budgetKind),
    spentLabel: spentMetricLabel(budgetKind),
    ceilingDisplay,
    remainingDisplay,
    spentDisplay,
    perPaymentDisplay: formatUsdcAtomic(BigInt(policy.maxPerPaymentAtomic || "0")),
    guaranteeCopy: limitGuaranteeCopy(budgetKind),
    networkLabel:
      policy.chainId === 31337 ? "Local Anvil" : `Chain ${policy.chainId}`,
    tokenLabel: "Mock USDC",
    permissionName: policy.label,
    pendingConfirmation: pending,
    walletBalanceSeparateNote:
      "Wallet / token balance is separate from this permission allowance. Do not treat them as interchangeable.",
  };
}
