/**
 * D15.3-D4A — Offline Gate 2 security hardening & permission preview regressions.
 * LOCAL / OFFLINE. No public writes, signatures, funding, or Gate 2B.
 */

import { describe, expect, it } from "vitest";
import { getAddress } from "viem";
import { buildBaseSepoliaGate2Proposal } from "../src/payment/autonomous/base-sepolia-gate2-proposal.ts";
import {
  GATE2_PRESIGNATURE_GUARANTEES,
  proposedRequestFromPreview,
  validateGate2AuthorizationEnvelope,
} from "../src/payment/autonomous/gate2-envelope-guards.ts";
import {
  GATE2_DELEGATION_MANAGER,
  GATE2_HYBRID_SA,
  GATE2_OWNER_EOA,
  GATE2_USDC,
} from "../src/payment/autonomous/gate2-identities.ts";
import {
  GATE2_FIXTURE_PERIOD_AMOUNT_ATOMIC,
  GATE2_FIXTURE_PER_PAYMENT_ATOMIC,
  gate2OfflineFixture,
} from "../src/payment/autonomous/gate2-offline-fixture.ts";
import { buildGate2PermissionPreview } from "../src/payment/autonomous/gate2-permission-preview.ts";
import { buildGate2SigningArchitecture } from "../src/payment/autonomous/gate2-signing-architecture.ts";
import { OPTION_B_ERC7710_LAB_GATE } from "../src/payment/erc7710-lab/constants.ts";
import { buildBaseSepoliaGate1Proposal } from "../src/payment/autonomous/base-sepolia-gate1-proposal.ts";

describe("D15.3-D4A Gate 2 hardening", () => {
  it("separates owner EOA from Hybrid delegator on a valid preview", () => {
    const preview = buildGate2PermissionPreview();
    expect(preview.controllerEoa).toBe(GATE2_OWNER_EOA);
    expect(preview.delegatorHybrid).toBe(GATE2_HYBRID_SA);
    expect(preview.controllerEoa.toLowerCase()).not.toBe(
      preview.delegatorHybrid.toLowerCase(),
    );
    expect(preview.unsignedDelegation.delegator).toBe(GATE2_HYBRID_SA);
    expect(preview.authorized).toBe(false);
    expect(preview.lifecycleState).toBe("offline-simulated");
    expect(preview.fixtureLabel).toMatch(/OFFLINE_FIXTURE/);
  });

  it("builds a complete SDK-encoded preview with period aggregate caveats", () => {
    const preview = buildGate2PermissionPreview({
      lifecycleState: "prepared-unsigned",
    });
    expect(preview.lifecycleState).toBe("prepared-unsigned");
    expect(preview.amounts.aggregateEnforcedOnChain).toBe(true);
    expect(preview.amounts.maxPerPaymentEnforcedOnChain).toBe(false);
    expect(preview.amounts.aggregatePerPeriodAtomic).toBe(
      GATE2_FIXTURE_PERIOD_AMOUNT_ATOMIC,
    );
    expect(preview.amounts.aggregatePerPeriodUsdc).toBe("0.003000");
    expect(preview.caveats.some((c) => c.role === "erc20-period-aggregate")).toBe(
      true,
    );
    expect(preview.caveats.some((c) => c.role === "redeemer-restriction")).toBe(
      true,
    );
    expect(
      preview.caveats.some((c) => c.role === "allowed-calldata-recipient"),
    ).toBe(true);
    expect(preview.signing.method).toBe("eth_signTypedData_v4");
    expect(preview.signing.verifyingContract).toBe(GATE2_DELEGATION_MANAGER);
    expect(preview.signing.typedData.message.delegator).toBe(GATE2_HYBRID_SA);
    expect(preview.publicTxRequiredToCreate).toBe(false);
    expect(preview.fundingRequiredToCreate).toBe(false);
    expect(preview.replay.delegationHash.startsWith("0x")).toBe(true);
  });

  it("passes envelope validation for a matching proposed typed-data request", () => {
    const preview = buildGate2PermissionPreview();
    const proposed = proposedRequestFromPreview(preview);
    const result = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed,
      chainSnapshot: {
        ownerCode: "0x",
        hybridCode: "0x60806040",
        observedChainId: 84532,
      },
      maxAllowedPeriodAtomic: GATE2_FIXTURE_PERIOD_AMOUNT_ATOMIC,
      maxAllowedPerPaymentAtomic: GATE2_FIXTURE_PER_PAYMENT_ATOMIC,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects missing period caveat on proposed typed data", () => {
    const preview = buildGate2PermissionPreview();
    const proposed = proposedRequestFromPreview(preview, {
      typedData: {
        domain: preview.signing.typedData.domain,
        primaryType: "Delegation",
        message: {
          delegator: preview.delegatorHybrid,
          delegate: preview.delegate,
          salt: BigInt(preview.replay.salt),
          caveats: preview.caveats
            .filter((c) => c.role !== "erc20-period-aggregate")
            .map((c) => ({ enforcer: c.enforcer, terms: c.terms })),
        },
      },
    });
    const result = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed,
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("CAVEAT_MISMATCH");
  });

  it("rejects wrong token in preview construction", () => {
    expect(() =>
      buildGate2PermissionPreview({
        token: "0x0000000000000000000000000000000000000001",
      }),
    ).toThrow(/token must be Base Sepolia USDC/);
  });

  it("rejects wrong recipient via envelope when encoded payTo drifts", () => {
    const preview = buildGate2PermissionPreview();
    const drifted = {
      ...preview,
      payTo: getAddress("0x00000000000000000000000000000000000000B1"),
    };
    const proposed = proposedRequestFromPreview(preview);
    const result = validateGate2AuthorizationEnvelope({
      approvedPreview: drifted,
      proposed,
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("WRONG_RECIPIENT");
  });

  it("rejects wrong redeemer when terms no longer embed approved redeemer", () => {
    const preview = buildGate2PermissionPreview();
    const drifted = {
      ...preview,
      redeemer: getAddress("0x00000000000000000000000000000000000000C1"),
    };
    const result = validateGate2AuthorizationEnvelope({
      approvedPreview: drifted,
      proposed: proposedRequestFromPreview(preview),
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("WRONG_REDEEMER");
  });

  it("rejects wrong chain", () => {
    const preview = buildGate2PermissionPreview();
    const proposed = proposedRequestFromPreview(preview, { chainId: 8453 });
    const result = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("WRONG_CHAIN");
  });

  it("rejects wrong signer (from ≠ owner)", () => {
    const preview = buildGate2PermissionPreview();
    const proposed = proposedRequestFromPreview(preview, {
      from: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    });
    const result = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed,
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("WRONG_OWNER");
  });

  it("rejects wrong signing method and blocks eth_sendTransaction", () => {
    const preview = buildGate2PermissionPreview();
    const wrong = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed: proposedRequestFromPreview(preview, {
        method: "eth_signTypedData",
      }),
    });
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.code).toBe("WRONG_SIGNATURE_METHOD");

    const blocked = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed: {
        method: "eth_sendTransaction",
        chainId: 84532,
        from: GATE2_OWNER_EOA,
        to: GATE2_DELEGATION_MANAGER,
      },
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe("SIGNING_PATH_BLOCKED");
  });

  it("rejects excess per-payment and excess period aggregate", () => {
    const preview = buildGate2PermissionPreview();
    const excessPayment = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed: proposedRequestFromPreview(preview),
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
      maxAllowedPerPaymentAtomic: 100n,
    });
    expect(excessPayment.ok).toBe(false);
    if (!excessPayment.ok) expect(excessPayment.code).toBe("EXCESS_PER_PAYMENT");

    const excessPeriod = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed: proposedRequestFromPreview(preview),
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
      maxAllowedPeriodAtomic: 100n,
    });
    expect(excessPeriod.ok).toBe(false);
    if (!excessPeriod.ok)
      expect(excessPeriod.code).toBe("EXCESS_PERIOD_AGGREGATE");
  });

  it("rejects wrong period reset semantics and invalid expiry on construction", () => {
    expect(() =>
      buildGate2PermissionPreview({
        startUnix: 2_000_000_000,
        expiryUnix: 1_000_000_000,
      }),
    ).toThrow(/expiry must be after start/);

    const preview = buildGate2PermissionPreview();
    const drifted = {
      ...preview,
      period: {
        ...preview.period,
        resetSemantics: "independent-per-payment-only",
      },
    };
    const result = validateGate2AuthorizationEnvelope({
      approvedPreview: drifted,
      proposed: proposedRequestFromPreview(preview),
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("INVALID_PERIOD_RESET");
  });

  it("rejects replay-sensitive salt drift", () => {
    const preview = buildGate2PermissionPreview();
    const proposed = proposedRequestFromPreview(preview, {
      typedData: {
        domain: preview.signing.typedData.domain,
        primaryType: "Delegation",
        message: {
          delegator: preview.delegatorHybrid,
          delegate: preview.delegate,
          salt: 999n,
          caveats: preview.caveats.map((c) => ({
            enforcer: c.enforcer,
            terms: c.terms,
          })),
        },
      },
    });
    const result = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed,
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("REPLAY_INPUT_DRIFT");
  });

  it("rejects unexpected EIP-7702 authorizationList and nonempty owner code", () => {
    const preview = buildGate2PermissionPreview();
    const authList = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed: proposedRequestFromPreview(preview, {
        authorizationList: [{ chainId: 84532 }],
      }),
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
    });
    expect(authList.ok).toBe(false);
    if (!authList.ok) expect(authList.code).toBe("UNEXPECTED_EIP7702");

    const code7702 = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed: proposedRequestFromPreview(preview),
      chainSnapshot: {
        ownerCode: "0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b",
        hybridCode: "0x60806040",
      },
    });
    expect(code7702.ok).toBe(false);
    if (!code7702.ok) expect(code7702.code).toBe("UNEXPECTED_EIP7702");
  });

  it("rejects unintended DelegationManager redemption and EIP-3009/Permit2", () => {
    const preview = buildGate2PermissionPreview();
    const redeem = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed: {
        method: "eth_signTypedData_v4",
        chainId: 84532,
        from: GATE2_OWNER_EOA,
        data: "0x3f3fe3bb0001",
        typedData: {
          domain: preview.signing.typedData.domain,
          primaryType: "Delegation",
          message: {
            delegator: preview.delegatorHybrid,
            delegate: preview.delegate,
            salt: BigInt(preview.replay.salt),
            caveats: preview.caveats.map((c) => ({
              enforcer: c.enforcer,
              terms: c.terms,
            })),
          },
        },
      },
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
    });
    expect(redeem.ok).toBe(false);
    if (!redeem.ok) expect(redeem.code).toBe("UNEXPECTED_DM_REDEMPTION");

    const permit = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed: proposedRequestFromPreview(preview, {
        method: "permit2_sign",
      }),
    });
    expect(permit.ok).toBe(false);
  });

  it("rejects displayed-vs-encoded mismatch and additional wallet requests", () => {
    const preview = buildGate2PermissionPreview();
    const mismatch = {
      ...preview,
      amounts: {
        ...preview.amounts,
        aggregatePerPeriodUsdc: "9.999000",
      },
    };
    const display = validateGate2AuthorizationEnvelope({
      approvedPreview: mismatch,
      proposed: proposedRequestFromPreview(preview),
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
    });
    expect(display.ok).toBe(false);
    if (!display.ok) expect(display.code).toBe("DISPLAY_ENCODED_MISMATCH");

    const extra = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed: proposedRequestFromPreview(preview, {
        additionalRequests: [{ method: "eth_sendTransaction" }],
      }),
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
    });
    expect(extra.ok).toBe(false);
    if (!extra.ok) expect(extra.code).toBe("ADDITIONAL_WALLET_REQUEST");
  });

  it("keeps all public financial gates closed", () => {
    expect(OPTION_B_ERC7710_LAB_GATE.open).toBe(false);
    expect(buildBaseSepoliaGate1Proposal().authorized).toBe(false);
    const gate2 = buildBaseSepoliaGate2Proposal();
    expect(gate2.authorized).toBe(false);
    expect(gate2.label).toBe("NOT AUTHORIZED");
    expect(gate2.proposedScope.x402Payments).toBe(0);
    expect(gate2.proposedScope.eip7702).toBe(false);
    expect(gate2.proposedScope.publicTxs).toBe(0);
  });

  it("documents recommended signing architecture without authorizing execution", () => {
    const arch = buildGate2SigningArchitecture();
    expect(arch.authorized).toBe(false);
    expect(arch.recommendedDesign.requiresUserOperationToCreate).toBe(false);
    expect(arch.recommendedDesign.requiresEip7702).toBe(false);
    expect(arch.feasibility.offchainEip712Without7702).toBe(true);
    expect(
      arch.alternativesEvaluated.some(
        (a) => a.name.includes("eth_sendTransaction") && a.status === "BLOCKED",
      ),
    ).toBe(true);
    expect(GATE2_PRESIGNATURE_GUARANTEES.blockedExecutionPaths.length).toBeGreaterThan(
      0,
    );
  });

  it("rejects owner-as-delegator typed data (D3B class)", () => {
    const preview = buildGate2PermissionPreview();
    const proposed = proposedRequestFromPreview(preview, {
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
    });
    const result = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed,
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("WRONG_HYBRID_DELEGATOR");
  });

  it("rejects wrong delegate in typed data", () => {
    const preview = buildGate2PermissionPreview();
    const proposed = proposedRequestFromPreview(preview, {
      typedData: {
        domain: preview.signing.typedData.domain,
        primaryType: "Delegation",
        message: {
          delegator: preview.delegatorHybrid,
          delegate: "0x0000000000000000000000000000000000000De1",
          salt: BigInt(preview.replay.salt),
          caveats: preview.caveats.map((c) => ({
            enforcer: c.enforcer,
            terms: c.terms,
          })),
        },
      },
    });
    const result = validateGate2AuthorizationEnvelope({
      approvedPreview: preview,
      proposed,
      chainSnapshot: { ownerCode: "0x", hybridCode: "0x60806040" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("WRONG_DELEGATE");
  });

  it("fixture helper exposes labeled offline values only", () => {
    const f = gate2OfflineFixture();
    expect(f.label).toMatch(/OFFLINE_FIXTURE/);
    expect(f.token).toBe(GATE2_USDC);
    expect(f.periodAmountAtomic).toBe(3_000n);
  });
});
