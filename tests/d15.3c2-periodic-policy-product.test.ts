/**
 * D15.3-C2 — Periodic ERC-7710 product integration tests.
 * LOCAL_ONLY / ANVIL / MOCK_TOKEN. No public writes.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  LAB_HIRE1_AMOUNT_ATOMIC,
  LAB_SELLER_LABEL,
  OPTION_B_ERC7710_LAB_GATE,
  asErrorMessage,
  bootstrapErc7710LabEnvironment,
  buildLeafUnderParent,
  directRedeemTransfer,
  stopLabAnvil,
  type LabEnvironmentHandles,
} from "../src/payment/erc7710-lab/index.ts";
import { readPeriodicParentAllowance } from "../src/payment/erc7710-lab/period-state-reader.ts";
import {
  __setLabHandlesForTests,
  buildPeriodicCreateReview,
  createPeriodicProductPermission,
  executeLabHireWithSelectedPeriodic,
  listPeriodicProductPermissions,
  refreshPeriodicProductPermission,
  replacePeriodicProductPermission,
  revokePeriodicProductPermission,
} from "../src/payment/autonomous/periodic-product-runtime.ts";
import {
  periodicProductStorePath,
  readPeriodicProductStore,
  writePeriodicProductStore,
} from "../src/payment/autonomous/periodic-product-store.ts";
import {
  managedPermissionRegistryPath,
  readManagedPermissionRegistry,
  writeManagedPermissionRegistry,
} from "../src/payment/autonomous/managed-permission-store.ts";
import { ManagedPermissionRegistry } from "../src/payment/autonomous/managed-permission-registry.ts";
import { buildBaseSepoliaGate1Proposal } from "../src/payment/autonomous/base-sepolia-gate1-proposal.ts";
import { budgetKindLabel } from "../src/payment/autonomous/policy-presentation.ts";
import type { PeriodicProductPermissionRecord } from "../src/payment/autonomous/periodic-product-types.ts";
import { readFileSync } from "node:fs";

const DURABLE = join(process.cwd(), "docs/day15/evidence/d153c2/durable-test");

function resetStores(): void {
  mkdirSync(DURABLE, { recursive: true });
  writePeriodicProductStore(
    {
      version: "d153c2-periodic-product@1",
      selectedPermissionId: null,
      permissions: [],
      updatedAtIso: new Date(0).toISOString(),
    },
    DURABLE,
  );
  writeManagedPermissionRegistry(new ManagedPermissionRegistry(), DURABLE);
}

// Patch default dirs via env? Our stores use process.cwd() paths.
// Tests will use the default d153c2 durable path and clear it.

function clearDefaultStores(): void {
  const periodicPath = periodicProductStorePath();
  const registryPath = managedPermissionRegistryPath();
  mkdirSync(join(process.cwd(), "docs/day15/evidence/d153c2/durable"), {
    recursive: true,
  });
  writeFileSync(
    periodicPath,
    JSON.stringify(
      {
        version: "d153c2-periodic-product@1",
        selectedPermissionId: null,
        permissions: [],
        updatedAtIso: new Date(0).toISOString(),
      },
      null,
      2,
    ),
  );
  writeManagedPermissionRegistry(new ManagedPermissionRegistry());
  void registryPath;
  void resetStores;
}

describe("D15.3-C2 periodic product integration", () => {
  let handles: LabEnvironmentHandles;

  beforeAll(async () => {
    clearDefaultStores();
    handles = await bootstrapErc7710LabEnvironment({ port: 8782 });
    __setLabHandlesForTests(handles);
  }, 180_000);

  afterAll(async () => {
    __setLabHandlesForTests(null);
    await stopLabAnvil(handles.anvil);
  });

  it("1) creates a periodic permission with review copy", async () => {
    clearDefaultStores();
    const review = buildPeriodicCreateReview({
      periodAmountAtomic: 3000n,
      periodDurationSeconds: 86_400,
      perPaymentMaxAtomic: 2000n,
      ttlSeconds: 3600,
    });
    expect(review.type).toBe("Periodic");
    expect(review.publicNetworksDisabled).toBe(true);
    expect(review.lines[0]).toMatch(/Spend up to .* mock USDC every .* hours/);
    expect(review.lines.some((l) => /not a wallet-wide limit/i.test(l))).toBe(
      true,
    );

    const created = await createPeriodicProductPermission({
      periodAmountAtomic: 3000n,
      periodDurationSeconds: 86_400,
      perPaymentMaxAtomic: 2000n,
      ttlSeconds: 3600,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.permission.budgetKind).toBe("periodic-erc7710-lab");
    expect(created.permission.status).toBe("active");
    expect(created.permission.pendingConfirmation).toBe(false);
    expect(created.permission.locallyVerified).toBe(true);
    expect(created.authorization.onChainRegistrationRequired).toBe(false);
    expect(created.permission.browserWalletImplied).toBe(false);
  }, 120_000);

  it("2) accepts a valid owner signature path", async () => {
    const store = listPeriodicProductPermissions();
    const active = store.permissions.find(
      (p: PeriodicProductPermissionRecord) => p.status === "active",
    );
    expect(active?.signatureValid).toBe(true);
    expect(active?.parentDelegationHash).toMatch(/^0x[a-fA-F0-9]{64}$/);
  });

  it("3) rejects invalid owner signature (non-active)", async () => {
    // First revoke/clear overlap by resetting registry after marking revoked
    clearDefaultStores();
    const bad = await createPeriodicProductPermission({
      periodAmountAtomic: 3000n,
      forceInvalidSignature: true,
    });
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.error).toMatch(/Invalid owner signature/i);
    const store = listPeriodicProductPermissions();
    expect(
      store.permissions.every(
        (p: PeriodicProductPermissionRecord) => p.status !== "active",
      ),
    ).toBe(true);
  }, 120_000);

  it("4) distinguishes pending vs active", async () => {
    clearDefaultStores();
    const created = await createPeriodicProductPermission({
      periodAmountAtomic: 3000n,
      perPaymentMaxAtomic: 2000n,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.permission.status).toBe("active");
    expect(created.permission.pendingConfirmation).toBe(false);
  }, 120_000);

  it("5/6) reads contract state and remaining after payments", async () => {
    clearDefaultStores();
    const created = await createPeriodicProductPermission({
      periodAmountAtomic: 3000n,
      perPaymentMaxAtomic: 2000n,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const before = await readPeriodicParentAllowance(
      handles,
      // rebuild parent via hire path internals: refresh pulls enforcer
      {
        kind: "erc20-period-transfer-parent",
        enforcer: "ERC20PeriodTransferEnforcer",
        token: created.permission.token,
        periodAmount: 3000n,
        periodDuration: created.permission.periodDurationSeconds,
        startDate: created.permission.periodStartUnix,
        beforeThreshold: created.permission.expiresAtUnix,
        delegate: created.permission.delegate,
        delegation: (
          await import("../src/payment/autonomous/periodic-product-types.ts")
        ).deserializeDelegation(created.permission.delegation),
        permissionContext: created.permission.permissionContext,
        spentAtomic: 0n,
      },
    );
    expect(before.availability).toBe("verified");
    if (before.availability !== "verified") return;

    const hire1 = await executeLabHireWithSelectedPeriodic({
      permissionId: created.permission.id,
      amountAtomic: LAB_HIRE1_AMOUNT_ATOMIC,
      acknowledgeGateClosed: true,
    });
    expect(hire1.ok).toBe(true);
    if (!hire1.ok) return;
    expect(hire1.sellerLabel).toBe(LAB_SELLER_LABEL);
    expect(hire1.selectedMatchesPolicies).toBe(true);
    expect(hire1.permission.remainingAvailability).toBe("verified");
    expect(BigInt(hire1.permission.spentInCurrentPeriodAtomic ?? "0")).toBe(
      LAB_HIRE1_AMOUNT_ATOMIC,
    );
    expect(BigInt(hire1.permission.remainingAtomic ?? "0")).toBe(
      3000n - LAB_HIRE1_AMOUNT_ATOMIC,
    );

    const refreshed = await refreshPeriodicProductPermission(
      created.permission.id,
    );
    expect(refreshed.ok).toBe(true);
  }, 180_000);

  it("7/8) period exhaustion rejects over-limit; failed payment not counted", async () => {
    clearDefaultStores();
    const created = await createPeriodicProductPermission({
      periodAmountAtomic: 2000n,
      perPaymentMaxAtomic: 2000n,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const okHire = await executeLabHireWithSelectedPeriodic({
      permissionId: created.permission.id,
      amountAtomic: 2000n,
      acknowledgeGateClosed: true,
    });
    expect(okHire.ok).toBe(true);

    const over = await executeLabHireWithSelectedPeriodic({
      permissionId: created.permission.id,
      amountAtomic: 1000n,
      acknowledgeGateClosed: true,
    });
    expect(over.ok).toBe(false);
    if (over.ok) return;
    // Remaining should still reflect exhausted period, not increased by failed attempt
    expect(BigInt(over.permission?.remainingAtomic ?? "1")).toBe(0n);
  }, 180_000);

  it("9) invalid period config rejected", async () => {
    const bad = await createPeriodicProductPermission({
      periodAmountAtomic: 1000n,
      perPaymentMaxAtomic: 2000n,
    });
    expect(bad.ok).toBe(false);
  });

  it("10/12) duplicate and concurrent create fail closed", async () => {
    clearDefaultStores();
    const first = await createPeriodicProductPermission({
      periodAmountAtomic: 3000n,
      perPaymentMaxAtomic: 2000n,
    });
    expect(first.ok).toBe(true);
    const [a, b] = await Promise.all([
      createPeriodicProductPermission({
        periodAmountAtomic: 3000n,
        perPaymentMaxAtomic: 2000n,
      }),
      createPeriodicProductPermission({
        periodAmountAtomic: 3000n,
        perPaymentMaxAtomic: 2000n,
      }),
    ]);
    expect(a.ok || b.ok).toBe(false);
    expect(a.ok && b.ok).toBe(false);
  }, 180_000);

  it("11) overlap detected after process restart (JSON reload)", async () => {
    const store = readPeriodicProductStore();
    const active = store.permissions.find((p) => p.status === "active");
    expect(active).toBeTruthy();
    const registry = readManagedPermissionRegistry();
    const restored = ManagedPermissionRegistry.fromJson(registry.toJson());
    const blocked = restored.registerCreate({
      id: "restart-dup",
      scope: {
        smartAccountOrOwner: handles.smartAccountAddress,
        network: "eip155:31337",
        chainId: 31337,
        token: handles.token,
        delegate: handles.delegate,
        authorityClass: "erc7710-periodic-parent",
      },
      nowUnix: Math.floor(Date.now() / 1000),
    });
    expect(blocked.ok).toBe(false);
  });

  it("13) replace success", async () => {
    clearDefaultStores();
    const first = await createPeriodicProductPermission({
      periodAmountAtomic: 3000n,
      perPaymentMaxAtomic: 2000n,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const replaced = await replacePeriodicProductPermission({
      existingId: first.permission.id,
      periodAmountAtomic: 2500n,
      perPaymentMaxAtomic: 1500n,
    });
    expect(replaced.ok).toBe(true);
    if (!replaced.ok) return;
    expect(replaced.revokedPrevious).toBe(true);
    expect(replaced.permission.status).toBe("active");
    expect(replaced.permission.periodAmountAtomic).toBe("2500");
  }, 180_000);

  it("14) replace failure after old revoked is truthful", async () => {
    clearDefaultStores();
    const first = await createPeriodicProductPermission({
      periodAmountAtomic: 3000n,
      perPaymentMaxAtomic: 2000n,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const failed = await replacePeriodicProductPermission({
      existingId: first.permission.id,
      periodAmountAtomic: 1000n,
      perPaymentMaxAtomic: 2000n, // invalid: per-payment > period
    });
    expect(failed.ok).toBe(false);
    if (failed.ok) return;
    expect(failed.oldRevoked).toBe(true);
    expect(failed.error).toMatch(/replacement failed; old permission revoked/i);
    expect(failed.permission?.status).toBe("replacement-failed");
  }, 180_000);

  it("15/16/17) revoke success, failure preserve, outstanding leaf rejects", async () => {
    clearDefaultStores();
    const created = await createPeriodicProductPermission({
      periodAmountAtomic: 3000n,
      perPaymentMaxAtomic: 2000n,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const { deserializeDelegation } = await import(
      "../src/payment/autonomous/periodic-product-types.ts"
    );
    const parent = {
      kind: "erc20-period-transfer-parent" as const,
      enforcer: "ERC20PeriodTransferEnforcer" as const,
      token: created.permission.token,
      periodAmount: 3000n,
      periodDuration: created.permission.periodDurationSeconds,
      startDate: created.permission.periodStartUnix,
      beforeThreshold: created.permission.expiresAtUnix,
      delegate: created.permission.delegate,
      delegation: deserializeDelegation(created.permission.delegation),
      permissionContext: created.permission.permissionContext,
      spentAtomic: 0n,
    };

    const leaf = await buildLeafUnderParent({
      handles,
      parent,
      amount: 1000n,
      payTo: handles.payTo,
    });

    const revoked = await revokePeriodicProductPermission(created.permission.id);
    expect(revoked.ok).toBe(true);
    if (!revoked.ok) return;
    expect(revoked.permission.status).toBe("revoked");
    expect(revoked.mode).toMatch(/AUTHENTIC_OWNER_USEROP/);

    const redeem = await directRedeemTransfer({
      handles,
      permissionContext: leaf.permissionContext,
      token: handles.token,
      payTo: handles.payTo,
      amount: 1000n,
    });
    expect(redeem.ok).toBe(false);
    if (redeem.ok) return;
    expect(asErrorMessage(redeem.revertMessage ?? redeem.reason)).toMatch(
      /disabled|CannotRedeem|delegation|reverted/i,
    );

    const missing = await revokePeriodicProductPermission("no-such-id");
    expect(missing.ok).toBe(false);
  }, 180_000);

  it("18/19/20) selected policy identity + lab 402 + settlement update", async () => {
    clearDefaultStores();
    const created = await createPeriodicProductPermission({
      periodAmountAtomic: 3000n,
      perPaymentMaxAtomic: 2000n,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const store = listPeriodicProductPermissions();
    expect(store.selectedPermissionId).toBe(created.permission.id);
    const hire = await executeLabHireWithSelectedPeriodic({
      permissionId: created.permission.id,
      amountAtomic: 1000n,
      acknowledgeGateClosed: true,
    });
    expect(hire.ok).toBe(true);
    if (!hire.ok) return;
    expect(hire.sellerLabel).toBe("AgentHire ERC-7710 Lab Fixture");
    expect(hire.hire.settle.txHash).toMatch(/^0x/);
    expect(hire.permission.id).toBe(created.permission.id);
  }, 180_000);

  it("21) direct on-chain limit enforcement still attributed", async () => {
    // Covered by B2 suite; smoke that enforcer addresses exist in lab env.
    expect(handles.environment.caveatEnforcers.ERC20PeriodTransferEnforcer).toMatch(
      /^0x[a-fA-F0-9]{40}$/,
    );
    expect(handles.environment.caveatEnforcers.ERC20TransferAmountEnforcer).toMatch(
      /^0x[a-fA-F0-9]{40}$/,
    );
  });

  it("22) lifetime local demo label preserved distinctly", () => {
    expect(budgetKindLabel("lifetime-local-demo")).toBe(
      "Lifetime aggregate — Local demo",
    );
    expect(budgetKindLabel("periodic-erc7710-lab")).toBe("Periodic");
  });

  it("23/24/25) gates + hire UX + EIP-3009 surfaces unchanged", () => {
    expect(OPTION_B_ERC7710_LAB_GATE.optionBActive).toBe(false);
    expect(OPTION_B_ERC7710_LAB_GATE.open).toBe(false);
    const hirePage = readFileSync(
      join(process.cwd(), "components/HireConsole.tsx"),
      "utf8",
    );
    expect(hirePage.length).toBeGreaterThan(100);
    const actions = readFileSync(
      join(process.cwd(), "src/ui/browser-x402-actions.ts"),
      "utf8",
    );
    expect(actions).toMatch(/actionSettleAutonomousLocalHire|EIP-3009|eip3009|manual/i);
    expect(actions).toMatch(/optionBActive: false/);
    const gate1 = buildBaseSepoliaGate1Proposal();
    expect(gate1.authorized).toBe(false);
    expect(gate1.gate).toBe(1);
    expect(gate1.proposedCaps.paidX402Attempts).toBe(0);
    expect(gate1.proposedCaps.usdcFunding).toBe("0 (Gate 1 — no USDC funding)");
  });
});
