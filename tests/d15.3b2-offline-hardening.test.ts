/**
 * D15.3-B2 — Offline security hardening + facilitator preflight tests.
 * OFFLINE_IMPLEMENTATION / LOCAL_ANVIL / MOCK_TOKEN / PUBLIC_READ_ONLY_PREFLIGHT.
 * NO_PUBLIC_WRITE / NO_REAL_PAYMENT / NO_PUSH.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import {
  LAB_AGGREGATE_CEILING_ATOMIC,
  LAB_HIRE1_AMOUNT_ATOMIC,
  LAB_HIRE2_AMOUNT_ATOMIC,
  LAB_PER_PAYMENT_CEILING_ATOMIC,
  OPTION_B_ERC7710_LAB_GATE,
  OWNER_REVOCATION_MODE,
  attemptLabHire,
  bootstrapErc7710LabEnvironment,
  buildLeafUnderParent,
  createPeriodicParentPermission,
  describePeriodicParentSemantics,
  directRedeemTransfer,
  probeMetaMaskFacilitatorHosts,
  assessLabPayloadCompatibility,
  buildBaseSepoliaReadinessPackage,
  readTokenBalance,
  revokeDelegationAsOwner,
  revokeLeafPermissionAsOwner,
  revokeParentPermission,
  stopLabAnvil,
  type LabEnvironmentHandles,
  type ParentPermissionRecord,
} from "../src/payment/erc7710-lab/index.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";

describe("D15.3-B2 offline hardening", () => {
  let handles: LabEnvironmentHandles;

  beforeAll(async () => {
    handles = await bootstrapErc7710LabEnvironment({ port: 8810 });
  }, 120_000);

  afterAll(async () => {
    await stopLabAnvil(handles?.anvil ?? null);
  });

  it("keeps all public/financial gates CLOSED", () => {
    expect(OPTION_B_ERC7710_LAB_GATE.open).toBe(false);
    expect(OPTION_B_ERC7710_LAB_GATE.optionBActive).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.optionBActive).toBe(false);
  });

  describe("Workstream A — authentic owner revocation", () => {
    it("revokes via owner UserOp (no anvil impersonation) before any payment", async () => {
      const env = await bootstrapErc7710LabEnvironment({ port: 8811 });
      try {
        const parent = await createPeriodicParentPermission(env);
        const result = await revokeDelegationAsOwner(env, parent.delegation);
        expect(result.mode).toBe(OWNER_REVOCATION_MODE);
        expect(result.userOpSender).toBe(env.smartAccountAddress);
        expect(result.target).toBe(env.environment.DelegationManager);

        const leaf = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        const settle = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(settle.ok).toBe(false);
        if (settle.ok) return;
        expect(settle.revertMessage ?? "").toMatch(
          /disabled|CannotRedeem|REDEEM_REVERTED|delegation|reverted/i,
        );
      } finally {
        await stopLabAnvil(env.anvil);
      }
    }, 120_000);

    it("revokes after partial payment; outstanding unused leaves fail", async () => {
      const env = await bootstrapErc7710LabEnvironment({ port: 8812 });
      try {
        const parent = await createPeriodicParentPermission(env);
        const paid = await attemptLabHire({
          handles: env,
          parent,
          amountAtomic: LAB_HIRE1_AMOUNT_ATOMIC,
          hireId: "b2-partial",
        });
        expect(paid.ok).toBe(true);

        const outstanding = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });

        await revokeParentPermission(env, parent);

        const reuseOutstanding = await directRedeemTransfer({
          handles: env,
          permissionContext: outstanding.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(reuseOutstanding.ok).toBe(false);

        const newLeaf = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        const reuseNew = await directRedeemTransfer({
          handles: env,
          permissionContext: newLeaf.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(reuseNew.ok).toBe(false);
      } finally {
        await stopLabAnvil(env.anvil);
      }
    }, 120_000);

    it("revoking one parent leaves an unrelated parent unaffected", async () => {
      const env = await bootstrapErc7710LabEnvironment({ port: 8813 });
      try {
        const parentA = await createPeriodicParentPermission(env, {
          periodAmount: 2000n,
          salt: "0x00000000000000000000000000000000000000000000000000000000000000a1",
        });
        const parentB = await createPeriodicParentPermission(env, {
          periodAmount: 2000n,
          salt: "0x00000000000000000000000000000000000000000000000000000000000000b2",
        });
        await revokeParentPermission(env, parentA);

        const hireB = await attemptLabHire({
          handles: env,
          parent: parentB,
          amountAtomic: LAB_HIRE1_AMOUNT_ATOMIC,
          hireId: "unrelated-parent",
        });
        expect(hireB.ok).toBe(true);

        const hireA = await attemptLabHire({
          handles: env,
          parent: parentA,
          amountAtomic: LAB_HIRE1_AMOUNT_ATOMIC,
          hireId: "revoked-parent",
        });
        expect(hireA.ok).toBe(false);
      } finally {
        await stopLabAnvil(env.anvil);
      }
    }, 120_000);

    it("distinguishes parent revocation from single-leaf revocation", async () => {
      const env = await bootstrapErc7710LabEnvironment({ port: 8814 });
      try {
        const parent = await createPeriodicParentPermission(env);
        const leaf1 = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        const leaf2 = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });

        await revokeLeafPermissionAsOwner(env, leaf1.leaf);

        const redeemDisabledLeaf = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf1.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(redeemDisabledLeaf.ok).toBe(false);

        const redeemSibling = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf2.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(redeemSibling.ok).toBe(true);
      } finally {
        await stopLabAnvil(env.anvil);
      }
    }, 120_000);
  });

  describe("Workstream B — direct on-chain negatives", () => {
    async function withParent(
      port: number,
      run: (
        env: LabEnvironmentHandles,
        parent: ParentPermissionRecord,
      ) => Promise<void>,
    ): Promise<void> {
      const env = await bootstrapErc7710LabEnvironment({ port });
      try {
        const parent = await createPeriodicParentPermission(env);
        await run(env, parent);
      } finally {
        await stopLabAnvil(env.anvil);
      }
    }

    it("(1) within leaf limit succeeds", async () => {
      await withParent(8821, async (env, parent) => {
        const leaf = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        const settle = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(settle.ok).toBe(true);
      });
    }, 120_000);

    it("(2) above leaf limit reverts via ERC20TransferAmountEnforcer", async () => {
      await withParent(8822, async (env, parent) => {
        const leaf = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        const settle = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC + 1n,
        });
        expect(settle.ok).toBe(false);
        if (settle.ok) return;
        expect(settle.revertMessage ?? "").toMatch(
          /ERC20TransferAmountEnforcer:(transfer-amount-exceeded|allowance-exceeded)/,
        );
      });
    }, 120_000);

    it("(3) below leaf but above remaining parent budget reverts via period enforcer", async () => {
      await withParent(8823, async (env, parent) => {
        expect(
          (
            await attemptLabHire({
              handles: env,
              parent,
              amountAtomic: LAB_HIRE1_AMOUNT_ATOMIC,
            })
          ).ok,
        ).toBe(true);
        expect(
          (
            await attemptLabHire({
              handles: env,
              parent,
              amountAtomic: LAB_HIRE2_AMOUNT_ATOMIC,
            })
          ).ok,
        ).toBe(true);
        // Leaf max 1000 still under per-payment, but parent exhausted.
        const leaf = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        const settle = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(settle.ok).toBe(false);
        if (settle.ok) return;
        expect(settle.revertMessage ?? "").toMatch(
          /ERC20PeriodTransferEnforcer:transfer-amount-exceeded/,
        );
      });
    }, 120_000);

    it("(4) wrong ERC-20 token reverts on-chain", async () => {
      await withParent(8824, async (env, parent) => {
        const wrong =
          "0x00000000000000000000000000000000000000C1" as const;
        const leaf = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
          asset: wrong,
        });
        const settle = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf.permissionContext,
          token: wrong,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(settle.ok).toBe(false);
      });
    }, 120_000);

    it("(5) wrong recipient reverts via AllowedCalldataEnforcer", async () => {
      await withParent(8825, async (env, parent) => {
        const leaf = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        const settle = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf.permissionContext,
          token: env.token,
          payTo: "0x00000000000000000000000000000000000000B1",
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(settle.ok).toBe(false);
        if (settle.ok) return;
        expect(settle.revertMessage ?? "").toMatch(
          /AllowedCalldataEnforcer|invalid-calldata|enforcer|reverted/i,
        );
      });
    }, 120_000);

    it("(6) wrong redeemer reverts via RedeemerEnforcer", async () => {
      await withParent(8826, async (env, parent) => {
        const leaf = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        const unexpected = privateKeyToAccount(
          "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
        );
        const unexpectedWallet = createWalletClient({
          account: unexpected,
          chain: foundry,
          transport: http(env.rpcUrl),
        });
        const settle = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
          redeemerWallet: unexpectedWallet as never,
        });
        expect(settle.ok).toBe(false);
        if (settle.ok) return;
        expect(settle.revertMessage ?? "").toMatch(
          /RedeemerEnforcer|unauthorized|redeemer|reverted/i,
        );
      });
    }, 120_000);

    it("(7) expired parent reverts via TimestampEnforcer", async () => {
      const env = await bootstrapErc7710LabEnvironment({ port: 8827 });
      try {
        const now = Math.floor(Date.now() / 1000);
        const parent = await createPeriodicParentPermission(env, {
          startDate: now - 100,
          ttlSeconds: 1,
        });
        await new Promise((r) => setTimeout(r, 1500));
        const leaf = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        const settle = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(settle.ok).toBe(false);
        if (settle.ok) return;
        expect(settle.revertMessage ?? "").toMatch(
          /TimestampEnforcer|not-active|timestamp|reverted/i,
        );
      } finally {
        await stopLabAnvil(env.anvil);
      }
    }, 120_000);

    it("(8) expired leaf reverts via TimestampEnforcer", async () => {
      await withParent(8828, async (env, parent) => {
        const leaf = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
          expirySeconds: 1,
        });
        await new Promise((r) => setTimeout(r, 1500));
        const settle = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(settle.ok).toBe(false);
        if (settle.ok) return;
        expect(settle.revertMessage ?? "").toMatch(
          /TimestampEnforcer|not-active|timestamp|reverted/i,
        );
      });
    }, 120_000);

    it("(9) disabled parent reverts", async () => {
      await withParent(8829, async (env, parent) => {
        await revokeParentPermission(env, parent);
        const leaf = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        const settle = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(settle.ok).toBe(false);
      });
    }, 120_000);

    it("(10) disabled leaf reverts where framework supports", async () => {
      await withParent(8830, async (env, parent) => {
        const leaf = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        await revokeLeafPermissionAsOwner(env, leaf.leaf);
        const settle = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(settle.ok).toBe(false);
      });
    }, 120_000);

    it("(11) replayed leaf cannot overspend", async () => {
      await withParent(8831, async (env, parent) => {
        const leaf = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(
          (
            await directRedeemTransfer({
              handles: env,
              permissionContext: leaf.permissionContext,
              token: env.token,
              payTo: env.payTo,
              amount: LAB_HIRE1_AMOUNT_ATOMIC,
            })
          ).ok,
        ).toBe(true);
        const replay = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(replay.ok).toBe(false);
        if (replay.ok) return;
        expect(replay.revertMessage ?? "").toMatch(
          /ERC20TransferAmountEnforcer:(transfer-amount-exceeded|allowance-exceeded)/,
        );
      });
    }, 120_000);

    it("(12) fresh leaf after exhaustion cannot restore spending", async () => {
      await withParent(8832, async (env, parent) => {
        expect(
          (
            await attemptLabHire({
              handles: env,
              parent,
              amountAtomic: LAB_HIRE1_AMOUNT_ATOMIC,
            })
          ).ok,
        ).toBe(true);
        expect(
          (
            await attemptLabHire({
              handles: env,
              parent,
              amountAtomic: LAB_HIRE2_AMOUNT_ATOMIC,
            })
          ).ok,
        ).toBe(true);
        const fresh = await buildLeafUnderParent({
          handles: env,
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        const settle = await directRedeemTransfer({
          handles: env,
          permissionContext: fresh.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(settle.ok).toBe(false);
        if (settle.ok) return;
        expect(settle.revertMessage ?? "").toMatch(
          /ERC20PeriodTransferEnforcer:transfer-amount-exceeded/,
        );
      });
    }, 120_000);

    it("(13) invalid session delegation signature rejected", async () => {
      await withParent(8833, async (env, parent) => {
        const rogue = privateKeyToAccount(
          "0x7c852118294e51e653532a3d5ff7751b6dc7e3c1f13818fb6b8addcc252d59ba",
        );
        const leaf = await buildLeafUnderParent({
          handles: { ...env, delegateAccount: rogue },
          parent,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
          sessionAccount: rogue,
        });
        const settle = await directRedeemTransfer({
          handles: env,
          permissionContext: leaf.permissionContext,
          token: env.token,
          payTo: env.payTo,
          amount: LAB_HIRE1_AMOUNT_ATOMIC,
        });
        expect(settle.ok).toBe(false);
      });
    }, 120_000);

    it("(14) sequential redemptions cannot exceed shared ceiling", async () => {
      await withParent(8834, async (env, parent) => {
        const amounts = [
          LAB_HIRE1_AMOUNT_ATOMIC,
          LAB_HIRE2_AMOUNT_ATOMIC,
          LAB_HIRE1_AMOUNT_ATOMIC,
        ];
        let successes = 0;
        for (const amount of amounts) {
          const leaf = await buildLeafUnderParent({
            handles: env,
            parent,
            amount,
          });
          const settle = await directRedeemTransfer({
            handles: env,
            permissionContext: leaf.permissionContext,
            token: env.token,
            payTo: env.payTo,
            amount,
          });
          if (settle.ok) successes += 1;
        }
        expect(successes).toBe(2);
        expect(await readTokenBalance(env, env.payTo)).toBe(
          LAB_AGGREGATE_CEILING_ATOMIC,
        );
      });
    }, 120_000);

    it("documents multi-parent authority is per-delegation, not wallet-global", async () => {
      const env = await bootstrapErc7710LabEnvironment({ port: 8835 });
      try {
        const parentA = await createPeriodicParentPermission(env, {
          periodAmount: 2000n,
          salt: "0x00000000000000000000000000000000000000000000000000000000000000c1",
        });
        const parentB = await createPeriodicParentPermission(env, {
          periodAmount: 2000n,
          salt: "0x00000000000000000000000000000000000000000000000000000000000000c2",
        });
        const hireA = await attemptLabHire({
          handles: env,
          parent: parentA,
          amountAtomic: 2000n,
        });
        expect(hireA.ok).toBe(true);
        const hireB = await attemptLabHire({
          handles: env,
          parent: parentB,
          amountAtomic: 2000n,
        });
        expect(hireB.ok).toBe(true);
        // Two independent parents of 2000 each → 4000 total > any single ceiling.
        expect(await readTokenBalance(env, env.payTo)).toBe(4000n);
      } finally {
        await stopLabAnvil(env.anvil);
      }
    }, 120_000);
  });

  describe("Workstream C — policy semantics", () => {
    it("documents periodic vs lifetime and multi-parent semantics", () => {
      const semantics = describePeriodicParentSemantics();
      expect(semantics.enforcer).toBe("ERC20PeriodTransferEnforcer");
      expect(semantics.answers).toHaveLength(8);
      expect(semantics.answers[0]?.periodicNotLifetime).toBe(true);
      expect(semantics.answers[3]?.answer).toMatch(/NO wallet-wide global ceiling/i);
      expect(semantics.spendingPoliciesTerminology.preferLabel).toMatch(
        /Periodic/,
      );
      expect(semantics.spendingPoliciesTerminology.avoidLabel).toMatch(
        /Lifetime/,
      );
    });
  });

  describe("Workstream D — facilitator preflight (read-only)", () => {
    it("probes MetaMask facilitator hosts without paid requests", async () => {
      const report = await probeMetaMaskFacilitatorHosts({ timeoutMs: 20_000 });
      expect(report.mode).toMatch(/READ_ONLY/);
      expect(report.sdkProdAddresses.length).toBeGreaterThan(0);
      expect(report.sdkDevAddresses.length).toBeGreaterThan(0);
      expect(report.hosts.length).toBe(4);
      // At least attempt each host; reachability may vary offline/network.
      for (const host of report.hosts) {
        expect(host.supportedUrl).toContain("/supported");
        expect(["prod-api", "dev-api"]).toContain(host.environmentType);
      }
      const compat = assessLabPayloadCompatibility();
      expect(compat.status).toBe("NOT_DEMONSTRATED");
    }, 90_000);
  });

  describe("Workstream E — Sepolia readiness plan", () => {
    it("emits plan-only readiness package without executing", () => {
      const pack = buildBaseSepoliaReadinessPackage();
      expect(pack.mode).toMatch(/PLAN_ONLY/);
      expect(pack.network).toBe("eip155:84532");
      expect(pack.proposedTestBudgetUsdc).toBe("0.01");
      expect(pack.stages[0]?.status).toBe("done");
      expect(pack.stages.find((s) => s.id === "5_real_testnet_payment")?.status).toBe(
        "requires_po",
      );
    });
  });
});
