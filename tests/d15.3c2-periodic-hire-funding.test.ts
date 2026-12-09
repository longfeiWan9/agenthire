/**
 * D15.3-C2 — Hire funding eligibility for periodic permissions.
 * Offline. No anvil.
 */

import { describe, expect, it } from "vitest";
import {
  periodicPermissionCanFundHire,
  selectFundablePeriodicPermission,
  type PeriodicProductPermissionRecord,
} from "../src/payment/autonomous/periodic-product-types.ts";

function permission(
  patch: Partial<PeriodicProductPermissionRecord>,
): PeriodicProductPermissionRecord {
  return {
    id: "perm-active",
    budgetKind: "periodic-erc7710-lab",
    title: "Agent spending permission",
    status: "active",
    pendingConfirmation: false,
    network: "eip155:31337",
    chainId: 31337,
    token: "0x998abeb3E57409262aE5b751f60747921B33613E",
    tokenDecimals: 6,
    tokenLabel: "Mock USDC",
    smartAccount: "0xD931f8e992507E17870af42E64b3c97430538496",
    owner: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    delegate: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    facilitator: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
    payTo: "0x00000000000000000000000000000000000000A4",
    periodAmountAtomic: "5000",
    periodDurationSeconds: 86_400,
    periodStartUnix: 0,
    perPaymentMaxAtomic: "1000",
    expiresAtUnix: 1796787252,
    parentDelegationHash: null,
    permissionContext: "0x",
    delegation: {
      delegate: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
      delegator: "0xD931f8e992507E17870af42E64b3c97430538496",
      authority:
        "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
      caveats: [],
      salt: "0x01",
      signature: "0x02",
    },
    signatureValid: true,
    locallyVerified: true,
    onChainDisabled: false,
    remainingAvailability: "verified",
    remainingAvailabilityReason: null,
    spentInCurrentPeriodAtomic: "0",
    remainingAtomic: "5000",
    currentPeriodStartUnix: 0,
    currentPeriodEndUnix: 86_400,
    lastVerifiedAtUnix: 0,
    createdAtUnix: 0,
    updatedAtUnix: 0,
    replacesId: null,
    lastRevokeTxHash: null,
    lastSettleTxHash: null,
    note: "",
    labOnly: true,
    optionBActive: false,
    browserWalletImplied: false,
    ...patch,
  };
}

describe("periodic permission hire funding", () => {
  it("treats an active permission with remaining allowance as fundable", () => {
    expect(periodicPermissionCanFundHire(permission({}))).toBe(true);
  });

  it("rejects revoked, exhausted, and zero-remaining permissions", () => {
    expect(
      periodicPermissionCanFundHire(permission({ status: "revoked" })),
    ).toBe(false);
    expect(
      periodicPermissionCanFundHire(permission({ status: "exhausted" })),
    ).toBe(false);
    expect(
      periodicPermissionCanFundHire(permission({ remainingAtomic: "0" })),
    ).toBe(false);
  });

  it("prefers the selected fundable permission over an older revoked one", () => {
    const active = permission({ id: "active" });
    const revoked = permission({ id: "old", status: "revoked" });
    const chosen = selectFundablePeriodicPermission({
      selectedPermissionId: "active",
      permissions: [revoked, active],
    });
    expect(chosen?.id).toBe("active");
  });
});
