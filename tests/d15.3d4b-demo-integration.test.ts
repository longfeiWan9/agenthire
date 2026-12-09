/**
 * D15.3-D4B — Demo integration: funder preference + permission semantics honesty.
 * OFFLINE only.
 */

import { describe, expect, it } from "vitest";
import { resolveAutonomousLocalFunder } from "../src/payment/autonomous/autonomous-local-funder.ts";
import { buildGate2PermissionPreview } from "../src/payment/autonomous/gate2-permission-preview.ts";
import {
  GATE2_HYBRID_SA,
  GATE2_OWNER_EOA,
} from "../src/payment/autonomous/gate2-identities.ts";
import {
  proposedRequestFromPreview,
  validateGate2AuthorizationEnvelope,
} from "../src/payment/autonomous/gate2-envelope-guards.ts";
import { OPTION_B_ERC7710_LAB_GATE } from "../src/payment/erc7710-lab/constants.ts";
import type { PeriodicProductPermissionRecord } from "../src/payment/autonomous/periodic-product-types.ts";
import type { SpendingPolicyView } from "../src/payment/autonomous/types.ts";
import { CaveatType, createDelegation, getSmartAccountsEnvironment } from "@metamask/smart-accounts-kit";

function lifetimePolicy(): SpendingPolicyView {
  return {
    policyId: "0x1111111111111111111111111111111111111111",
    owner: GATE2_OWNER_EOA,
    delegate: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    allowedPayTo: "0x00000000000000000000000000000000000000A4",
    maxPerPaymentAtomic: "2000",
    aggregateCeilingAtomic: "10000",
    spentAtomic: "0",
    remainingAtomic: "10000",
    expiresAt: Math.floor(Date.now() / 1000) + 86_400,
    active: true,
    chainId: 31337,
    managerAddress: "0x2222222222222222222222222222222222222222",
    label: "Local demo — contract-enforced spending policy",
    budgetKind: "lifetime-local-demo",
  };
}

function periodic(
  overrides: Partial<PeriodicProductPermissionRecord> = {},
): PeriodicProductPermissionRecord {
  return {
    id: "periodic-1",
    version: "d153c2-periodic-product@1",
    status: "active",
    pendingConfirmation: false,
    budgetKind: "periodic-erc7710-lab",
    createdAtIso: new Date(0).toISOString(),
    updatedAtIso: new Date(0).toISOString(),
    periodAmountAtomic: "3000",
    perPaymentMaxAtomic: "2000",
    periodDurationSeconds: 86_400,
    expiresAtUnix: Math.floor(Date.now() / 1000) + 3_600,
    remainingAtomic: "3000",
    remainingAvailability: "verified",
    remainingAvailabilityReason: null,
    spentAtomic: "0",
    currentPeriodStartUnix: Math.floor(Date.now() / 1000),
    currentPeriodEndUnix: Math.floor(Date.now() / 1000) + 86_400,
    smartAccount: GATE2_HYBRID_SA,
    delegate: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    token: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    networkLabel: "Local Anvil (31337)",
    chainId: 31337,
    ...overrides,
  } as PeriodicProductPermissionRecord;
}

describe("D15.3-D4B demo integration", () => {
  it("prefers selected periodic over usable lifetime local-demo", () => {
    const funder = resolveAutonomousLocalFunder({
      lifetimePolicy: lifetimePolicy(),
      periodicStore: {
        selectedPermissionId: "periodic-1",
        permissions: [periodic()],
      },
    });
    expect(funder.kind).toBe("periodic-erc7710-lab");
    if (funder.kind === "periodic-erc7710-lab") {
      expect(funder.permission.id).toBe("periodic-1");
    }
  });

  it("falls back to lifetime when periodic cannot fund", () => {
    const funder = resolveAutonomousLocalFunder({
      lifetimePolicy: lifetimePolicy(),
      periodicStore: {
        selectedPermissionId: "periodic-1",
        permissions: [periodic({ status: "revoked" })],
      },
    });
    expect(funder.kind).toBe("lifetime-local-demo");
  });

  it("Gate2 parent preview still declares per-payment NOT on-chain enforced", () => {
    const preview = buildGate2PermissionPreview();
    expect(preview.amounts.maxPerPaymentEnforcedOnChain).toBe(false);
    expect(preview.amounts.aggregateEnforcedOnChain).toBe(true);
    expect(preview.amounts.maxPerPaymentNote).toMatch(/Not contract-enforced/i);
    expect(
      preview.caveats.some((c) => c.role === "erc20-period-aggregate"),
    ).toBe(true);
    expect(
      preview.caveats.some((c) =>
        c.role.toLowerCase().includes("transfer-amount"),
      ),
    ).toBe(false);
    expect(preview.controllerEoa).not.toBe(preview.delegatorHybrid);
  });

  it("SDK can encode leaf-style Erc20TransferAmount under a period parent (composition)", () => {
    const env = getSmartAccountsEnvironment(84532);
    const leafish = createDelegation({
      environment: env,
      from: GATE2_HYBRID_SA,
      to: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
      salt: "0x2",
      scope: {
        type: CaveatType.Erc20PeriodTransfer,
        tokenAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
        periodAmount: 3000n,
        periodDuration: 86_400,
        startDate: 1_733_702_400,
      },
      caveats: [
        {
          type: CaveatType.Erc20TransferAmount,
          tokenAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
          maxAmount: 2000n,
        },
      ],
    });
    const hasTransferAmount = leafish.caveats.some(
      (c) =>
        c.enforcer.toLowerCase() ===
        env.caveatEnforcers.ERC20TransferAmountEnforcer.toLowerCase(),
    );
    expect(hasTransferAmount).toBe(true);
    // Cumulative maxAmount ≠ parent period reset; Gate2 parent preview correctly omits it.
  });

  it("preserves Gate2 envelope anti-7702 / owner-as-delegator rejection", () => {
    const preview = buildGate2PermissionPreview();
    const blocked = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed: {
        method: "eth_sendTransaction",
        chainId: 84532,
        from: GATE2_OWNER_EOA,
        authorizationList: [{}],
      },
    });
    expect(blocked.ok).toBe(false);

    const ownerDelegator = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed: proposedRequestFromPreview(preview, {
        typedData: {
          domain: preview.signing.typedData.domain,
          primaryType: "Delegation",
          message: {
            delegator: GATE2_OWNER_EOA,
            delegate: preview.delegate,
            salt: BigInt(preview.replay.salt),
            caveats: preview.caveats.map((c) => ({
              enforcer: c.enforcer,
              terms: c.terms,
            })),
          },
        },
      }),
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
    });
    expect(ownerDelegator.ok).toBe(false);
  });

  it("keeps public financial gates closed", () => {
    expect(OPTION_B_ERC7710_LAB_GATE.open).toBe(false);
  });
});
