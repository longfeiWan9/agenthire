/**
 * D15.3-C1 — Spending policy semantics, overlap safeguard, presentation.
 * LOCAL / OFFLINE. No public network writes.
 */

import { describe, expect, it } from "vitest";
import {
  displayStatusLabel,
  formatUsdcAtomic,
  parseUsdcHumanToAtomic,
  periodIndexAt,
  periodWindowAt,
  remainingLifetimeLocalDemoAllowance,
  remainingPeriodicAllowance,
  resolveUserFacingStatus,
  scopesOverlap,
  budgetKindLabel,
} from "../src/payment/autonomous/policy-presentation.ts";
import { ManagedPermissionRegistry } from "../src/payment/autonomous/managed-permission-registry.ts";
import { presentSpendingPolicy } from "../src/payment/autonomous/policy-view-model.ts";
import type { SpendingPolicyView } from "../src/payment/autonomous/types.ts";
import { buildBaseSepoliaPilotPackage } from "../src/payment/autonomous/base-sepolia-pilot-package.ts";

const SCOPE_A = {
  smartAccountOrOwner: "0x1111111111111111111111111111111111111111",
  network: "local-anvil",
  chainId: 31337,
  token: "0x2222222222222222222222222222222222222222",
  delegate: "0x3333333333333333333333333333333333333333",
  authorityClass: "local-demo-lifetime" as const,
};

const SCOPE_B = {
  ...SCOPE_A,
  token: "0x4444444444444444444444444444444444444444",
};

function samplePolicy(
  patch: Partial<SpendingPolicyView> = {},
): SpendingPolicyView {
  return {
    policyId: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    owner: "0x1111111111111111111111111111111111111111",
    delegate: "0x3333333333333333333333333333333333333333",
    asset: "0x2222222222222222222222222222222222222222",
    allowedPayTo: "0x5555555555555555555555555555555555555555",
    maxPerPaymentAtomic: "2000",
    aggregateCeilingAtomic: "10000",
    spentAtomic: "3000",
    remainingAtomic: "7000",
    expiresAt: 2_000_000_000,
    active: true,
    chainId: 31337,
    managerAddress: "0x6666666666666666666666666666666666666666",
    label: "Local demo — contract-enforced spending policy",
    budgetKind: "lifetime-local-demo",
    ...patch,
  };
}

describe("D15.3-C1 atomic USDC formatting", () => {
  it("formats and parses without floating point enforcement math", () => {
    expect(formatUsdcAtomic(3000n)).toBe("0.003000");
    expect(parseUsdcHumanToAtomic("0.003")).toBe(3000n);
    expect(parseUsdcHumanToAtomic("1.5")).toBe(1_500_000n);
    expect(parseUsdcHumanToAtomic("1.1234567")).toBeNull();
  });
});

describe("D15.3-C1 periodic vs lifetime terminology", () => {
  it("labels local demo as lifetime aggregate, not Periodic", () => {
    expect(budgetKindLabel("lifetime-local-demo")).toBe(
      "Lifetime aggregate — Local demo",
    );
    expect(budgetKindLabel("periodic")).toBe("Periodic");
    const presented = presentSpendingPolicy(samplePolicy());
    expect(presented.budgetKind).toBe("lifetime-local-demo");
    expect(presented.budgetKindLabel).not.toMatch(/Periodic/i);
    expect(presented.ceilingLabel).toBe("Lifetime ceiling");
    expect(presented.remainingLabel).toBe("Remaining lifetime allowance");
    expect(presented.guaranteeCopy).toMatch(/lifetime aggregate/i);
    expect(presented.guaranteeCopy).toMatch(/not a wallet-global MetaMask ceiling/i);
  });

  it("presents periodic permissions with period labels", () => {
    const presented = presentSpendingPolicy(
      samplePolicy({
        budgetKind: "periodic",
        periodDurationSeconds: 3600,
        periodAmountAtomic: "10000",
        periodStartUnix: 1_000_000,
        spentInCurrentPeriodAtomic: "2500",
        remainingAvailability: "verified",
      }),
      { nowUnix: 1_000_100 },
    );
    expect(presented.budgetKindLabel).toBe("Periodic");
    expect(presented.ceilingLabel).toBe("Max per period");
    expect(presented.spentLabel).toBe("Spent this period");
    expect(presented.remainingDisplay).toBe("0.007500");
    expect(presented.guaranteeCopy).toMatch(/per period/i);
    expect(presented.guaranteeCopy).toMatch(/not a wallet-global ceiling/i);
  });
});

describe("D15.3-C1 period reset / boundaries / expiry", () => {
  const start = 1_700_000_000;
  const duration = 3600;

  it("computes period index timezone-independently at boundaries", () => {
    expect(periodIndexAt(start - 1, start, duration)).toBe(-1);
    expect(periodIndexAt(start, start, duration)).toBe(0);
    expect(periodIndexAt(start + duration - 1, start, duration)).toBe(0);
    expect(periodIndexAt(start + duration, start, duration)).toBe(1);
    const w0 = periodWindowAt(start, start, duration);
    expect(w0.index).toBe(0);
    expect(w0.endUnix - w0.startUnix).toBe(duration);
  });

  it("resets remaining at period boundary (unused does not roll over)", () => {
    const beforeReset = remainingPeriodicAllowance({
      nowUnix: start + duration - 1,
      periodStartUnix: start,
      periodDurationSeconds: duration,
      periodAmountAtomic: 10_000n,
      spentInCurrentPeriodAtomic: 9_000n,
      expiresAtUnix: start + duration * 10,
      revoked: false,
    });
    expect(beforeReset.remainingAtomic).toBe(1_000n);

    // Next period: spentInCurrentPeriod must be for the *current* period (0 after reset).
    const afterReset = remainingPeriodicAllowance({
      nowUnix: start + duration,
      periodStartUnix: start,
      periodDurationSeconds: duration,
      periodAmountAtomic: 10_000n,
      spentInCurrentPeriodAtomic: 0n,
      expiresAtUnix: start + duration * 10,
      revoked: false,
    });
    expect(afterReset.remainingAtomic).toBe(10_000n);
  });

  it("expiry before period end zeroes remaining", () => {
    const snap = remainingPeriodicAllowance({
      nowUnix: start + 100,
      periodStartUnix: start,
      periodDurationSeconds: duration,
      periodAmountAtomic: 10_000n,
      spentInCurrentPeriodAtomic: 0n,
      expiresAtUnix: start + 50,
      revoked: false,
    });
    expect(snap.remainingAtomic).toBe(0n);
    expect(
      resolveUserFacingStatus({
        revoked: false,
        nowUnix: start + 100,
        expiresAtUnix: start + 50,
        remainingAtomic: 0n,
        allowanceAvailability: "verified",
        budgetKind: "periodic",
      }),
    ).toBe("Expired");
  });

  it("expiry after a period reset still expires", () => {
    const status = resolveUserFacingStatus({
      revoked: false,
      nowUnix: start + duration * 3,
      expiresAtUnix: start + duration * 2 + 10,
      remainingAtomic: 10_000n,
      allowanceAvailability: "verified",
      budgetKind: "periodic",
    });
    expect(status).toBe("Expired");
  });

  it("partially and fully consumed periods", () => {
    const partial = remainingPeriodicAllowance({
      nowUnix: start + 10,
      periodStartUnix: start,
      periodDurationSeconds: duration,
      periodAmountAtomic: 10_000n,
      spentInCurrentPeriodAtomic: 4_000n,
      expiresAtUnix: start + 86_400,
      revoked: false,
    });
    expect(partial.remainingAtomic).toBe(6_000n);
    const full = remainingPeriodicAllowance({
      nowUnix: start + 10,
      periodStartUnix: start,
      periodDurationSeconds: duration,
      periodAmountAtomic: 10_000n,
      spentInCurrentPeriodAtomic: 10_000n,
      expiresAtUnix: start + 86_400,
      revoked: false,
    });
    expect(full.remainingAtomic).toBe(0n);
    expect(
      resolveUserFacingStatus({
        revoked: false,
        nowUnix: start + 10,
        expiresAtUnix: start + 86_400,
        remainingAtomic: 0n,
        allowanceAvailability: "verified",
        budgetKind: "periodic",
      }),
    ).toBe("Exhausted for current period");
  });

  it("revoked zeroes remaining and surfaces Revoked", () => {
    const snap = remainingPeriodicAllowance({
      nowUnix: start + 10,
      periodStartUnix: start,
      periodDurationSeconds: duration,
      periodAmountAtomic: 10_000n,
      spentInCurrentPeriodAtomic: 1_000n,
      expiresAtUnix: start + 86_400,
      revoked: true,
    });
    expect(snap.remainingAtomic).toBe(0n);
    expect(
      resolveUserFacingStatus({
        revoked: true,
        nowUnix: start + 10,
        expiresAtUnix: start + 86_400,
        remainingAtomic: 0n,
        allowanceAvailability: "verified",
        budgetKind: "periodic",
      }),
    ).toBe("Revoked");
  });
});

describe("D15.3-C1 lifetime local-demo remaining", () => {
  it("does not reset by period", () => {
    const snap = remainingLifetimeLocalDemoAllowance({
      nowUnix: 1_700_000_000,
      lifetimeCeilingAtomic: 10_000n,
      spentAtomic: 3_000n,
      expiresAtUnix: 2_000_000_000,
      revoked: false,
    });
    expect(snap.remainingAtomic).toBe(7_000n);
    expect(snap.label).toMatch(/does not reset/i);
  });

  it("maps lifetime exhaustion to Exhausted display label", () => {
    const status = resolveUserFacingStatus({
      revoked: false,
      nowUnix: 1,
      expiresAtUnix: 9_999_999_999,
      remainingAtomic: 0n,
      allowanceAvailability: "verified",
      budgetKind: "lifetime-local-demo",
    });
    expect(displayStatusLabel(status, "lifetime-local-demo", 0n)).toBe(
      "Exhausted",
    );
  });
});

describe("D15.3-C1 unavailable remaining", () => {
  it("shows Unavailable rather than a fake precise balance", () => {
    const presented = presentSpendingPolicy(
      samplePolicy({
        budgetKind: "periodic",
        periodDurationSeconds: null,
        remainingAvailability: "unavailable",
        remainingAvailabilityReason: "enforcer period state not readable",
      }),
    );
    expect(presented.remainingDisplay).toBe("Unavailable");
    expect(presented.statusLabel).toBe("Unavailable / unverified");
  });
});

describe("D15.3-C1 overlap safeguard", () => {
  it("blocks second overlapping active parent", () => {
    const reg = new ManagedPermissionRegistry();
    const now = 1_700_000_000;
    const a = reg.registerCreate({ id: "p1", scope: SCOPE_A, nowUnix: now });
    expect(a.ok).toBe(true);
    reg.confirmActive({ id: "p1", nowUnix: now, verified: true });
    const b = reg.registerCreate({ id: "p2", scope: SCOPE_A, nowUnix: now + 1 });
    expect(b.ok).toBe(false);
    if (!b.ok) {
      expect(b.decision.kind).toBe("overlap-blocked");
      expect(b.preserved?.id).toBe("p1");
    }
  });

  it("allows replacement and restores prior on abort", () => {
    const reg = new ManagedPermissionRegistry();
    const now = 1_700_000_000;
    reg.registerCreate({ id: "p1", scope: SCOPE_A, nowUnix: now });
    reg.confirmActive({ id: "p1", nowUnix: now, verified: true });
    const repl = reg.registerCreate({
      id: "p2",
      scope: SCOPE_A,
      nowUnix: now + 1,
      replaceExistingId: "p1",
    });
    expect(repl.ok).toBe(true);
    expect(reg.get("p1")?.status).toBe("replacing");
    const aborted = reg.abortPending({
      id: "p2",
      nowUnix: now + 2,
      reason: "chain-failed",
    });
    expect(aborted.preservedPriorId).toBe("p1");
    expect(reg.get("p1")?.status).toBe("active");
    expect(reg.get("p2")?.status).toBe("revoked");
  });

  it("confirmActive revokes prior only after verified replacement", () => {
    const reg = new ManagedPermissionRegistry();
    const now = 1_700_000_000;
    reg.registerCreate({ id: "p1", scope: SCOPE_A, nowUnix: now });
    reg.confirmActive({ id: "p1", nowUnix: now, verified: true });
    reg.registerCreate({
      id: "p2",
      scope: SCOPE_A,
      nowUnix: now + 1,
      replaceExistingId: "p1",
    });
    const unverified = reg.confirmActive({
      id: "p2",
      nowUnix: now + 2,
      verified: false,
    });
    expect(unverified.ok).toBe(false);
    expect(reg.get("p1")?.status).toBe("replacing");
    reg.confirmActive({ id: "p2", nowUnix: now + 3, verified: true });
    expect(reg.get("p1")?.status).toBe("revoked");
    expect(reg.get("p2")?.status).toBe("active");
  });

  it("allows distinct non-overlapping scopes", () => {
    const reg = new ManagedPermissionRegistry();
    const now = 1_700_000_000;
    reg.registerCreate({ id: "p1", scope: SCOPE_A, nowUnix: now });
    reg.confirmActive({ id: "p1", nowUnix: now, verified: true });
    const b = reg.registerCreate({ id: "p2", scope: SCOPE_B, nowUnix: now });
    expect(b.ok).toBe(true);
    expect(scopesOverlap(SCOPE_A, SCOPE_B)).toBe(false);
  });

  it("treats pending and replacing as blocking overlap", () => {
    const reg = new ManagedPermissionRegistry();
    const now = 1_700_000_000;
    reg.registerCreate({ id: "p1", scope: SCOPE_A, nowUnix: now });
    // still pending
    const dup = reg.registerCreate({ id: "p2", scope: SCOPE_A, nowUnix: now + 1 });
    expect(dup.ok).toBe(false);
  });

  it("allows create after previous revoked or expired", () => {
    const reg = new ManagedPermissionRegistry();
    const now = 1_700_000_000;
    reg.registerCreate({ id: "p1", scope: SCOPE_A, nowUnix: now });
    reg.confirmActive({ id: "p1", nowUnix: now, verified: true });
    reg.markRevoked({ id: "p1", nowUnix: now + 1, verified: true });
    const again = reg.registerCreate({ id: "p2", scope: SCOPE_A, nowUnix: now + 2 });
    expect(again.ok).toBe(true);
  });

  it("rejects unverified revoke marking", () => {
    const reg = new ManagedPermissionRegistry();
    const now = 1_700_000_000;
    reg.registerCreate({ id: "p1", scope: SCOPE_A, nowUnix: now });
    reg.confirmActive({ id: "p1", nowUnix: now, verified: true });
    const bad = reg.markRevoked({ id: "p1", nowUnix: now + 1, verified: false });
    expect(bad.ok).toBe(false);
    expect(reg.get("p1")?.status).toBe("active");
  });

  it("survives JSON round-trip (process restart / stale cache shape)", () => {
    const reg = new ManagedPermissionRegistry();
    const now = 1_700_000_000;
    reg.registerCreate({ id: "p1", scope: SCOPE_A, nowUnix: now });
    reg.confirmActive({ id: "p1", nowUnix: now, verified: true });
    const restored = ManagedPermissionRegistry.fromJson(reg.toJson());
    const blocked = restored.registerCreate({
      id: "p2",
      scope: SCOPE_A,
      nowUnix: now + 5,
    });
    expect(blocked.ok).toBe(false);
  });
});

describe("D15.3-C1 wallet vs permission separation", () => {
  it("presentation never equates wallet balance with allowance", () => {
    const presented = presentSpendingPolicy(samplePolicy(), {
      walletBalanceAtomic: "999999999",
    });
    expect(presented.walletBalanceSeparateNote).toMatch(/separate/i);
    expect(presented.remainingDisplay).toBe("0.007000");
    expect(presented.remainingDisplay).not.toBe("999.999999");
  });

  it("never claims wallet-global guarantee in copy", () => {
    const presented = presentSpendingPolicy(
      samplePolicy({ budgetKind: "periodic", periodDurationSeconds: 60 }),
    );
    expect(presented.guaranteeCopy.toLowerCase()).toContain(
      "not a wallet-global",
    );
  });
});

describe("D15.3-C1 user-facing status never raw enums", () => {
  it("uses readable labels including Pending confirmation", () => {
    expect(
      resolveUserFacingStatus({
        pendingConfirmation: true,
        revoked: false,
        nowUnix: 1,
        expiresAtUnix: 9,
        remainingAtomic: 1n,
        allowanceAvailability: "verified",
        budgetKind: "lifetime-local-demo",
      }),
    ).toBe("Pending confirmation");
    const presented = presentSpendingPolicy(
      samplePolicy({ pendingConfirmation: true, active: true }),
    );
    expect(presented.statusLabel).toBe("Pending confirmation");
    expect(presented.statusLabel).not.toMatch(/pendingConfirmation|ACTIVE|REVOKED/);
  });
});

describe("D15.3-C1 pilot package (proposal only)", () => {
  it("builds a gate-separated Base Sepolia package without authorizing spend", () => {
    const pkg = buildBaseSepoliaPilotPackage();
    expect(pkg.chainId).toBe(84532);
    expect(pkg.authorized).toBe(false);
    expect(pkg.gates).toHaveLength(5);
    expect(pkg.gates.map((g) => g.id)).toEqual([
      "public-testnet-setup",
      "permission-creation",
      "paid-fixture-settlement",
      "negative-spending-limit-tests",
      "revocation-and-cleanup",
    ]);
    expect(pkg.truthfulScope.sellerIsAgentHireLabFixture).toBe(true);
    expect(pkg.truthfulScope.notThirdPartyMarketplaceAdoption).toBe(true);
    expect(pkg.proposedExposure.maxUsdcTransferredHuman).toBe("0.01");
    expect(pkg.proposedExposure.note).toMatch(/NOT authorized/i);
  });
});
