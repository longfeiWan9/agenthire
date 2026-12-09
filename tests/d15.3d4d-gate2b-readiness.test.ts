/**
 * D15.3-D4D-A — Gate 2B authorization readiness (offline).
 */

import { describe, expect, it } from "vitest";
import {
  assertGate2bNotSignable,
  buildGate2bAuthorizationPackage,
  buildGate2bIllustrativeEncodingWithDraftPayTo,
  GATE2B_PROPOSED_REDEEMERS,
} from "../src/payment/autonomous/base-sepolia-gate2b-authorization-package.ts";
import {
  GATE2_HYBRID_SA,
  GATE2_OWNER_EOA,
  GATE2_USDC,
} from "../src/payment/autonomous/gate2-identities.ts";
import { buildGate2PermissionPreview } from "../src/payment/autonomous/gate2-permission-preview.ts";
import {
  proposedRequestFromPreview,
  validateGate2AuthorizationEnvelope,
} from "../src/payment/autonomous/gate2-envelope-guards.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("D15.3-D4D-A Gate 2B readiness", () => {
  it("builds a NON-SIGNABLE NOT AUTHORIZED package with blocking unresolved fields", () => {
    const pkg = buildGate2bAuthorizationPackage();
    expect(pkg.authorized).toBe(false);
    expect(pkg.label).toBe("NOT AUTHORIZED");
    expect(pkg.signable).toBe(false);
    expect(pkg.identities.payTo).toBeNull();
    expect(pkg.identities.payToStatus).toBe("UNRESOLVED");
    expect(pkg.identities.proposedDelegate).toBeNull();
    expect(pkg.identities.proposedDelegateStatus).toBe("UNRESOLVED");
    expect(pkg.identities.controllerEoa).toBe(GATE2_OWNER_EOA);
    expect(pkg.identities.delegatorHybrid).toBe(GATE2_HYBRID_SA);
    expect(pkg.identities.proposedRedeemers).toEqual([
      ...GATE2B_PROPOSED_REDEEMERS,
    ]);
    expect(pkg.limits.periodAmountEnforcedOnChain).toBe(true);
    expect(pkg.limits.perPaymentEnforcedOnChain).toBe(false);
    expect(pkg.token.address).toBe(GATE2_USDC);
    expect(pkg.signing.eip7702).toBe(false);
    expect(pkg.signing.eip3009OrPermit2Fallback).toBe(false);
    assertGate2bNotSignable(pkg);
    const blockers = pkg.unresolvedFields.filter((f) => f.blocksSigning);
    expect(blockers.map((b) => b.field)).toContain("payTo");
    expect(blockers.map((b) => b.field)).toContain("delegate");
  });

  it("can illustrate SDK encoding with a draft payTo without authorizing signing", () => {
    const enc = buildGate2bIllustrativeEncodingWithDraftPayTo(
      "0x00000000000000000000000000000000000000A4",
    );
    expect(enc.illustrativeOnly).toBe(true);
    expect(enc.notForSigning).toBe(true);
    expect(enc.caveats.length).toBeGreaterThan(3);
    expect(enc.delegationHash.startsWith("0x")).toBe(true);
  });

  it("preserves D4A envelope anti-7702 / owner-as-delegator guards", () => {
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

  it("records offline ERC-1271 PASS evidence from fork script", () => {
    const raw = readFileSync(
      join(
        process.cwd(),
        "docs/day15/evidence/d153d4d/erc1271-offline-validation.json",
      ),
      "utf8",
    );
    const evidence = JSON.parse(raw) as {
      erc1271Pass: boolean;
      neverUsedRealOwnerKey: boolean;
      sameImplAsProduction: boolean;
      productionHybridRejectsThrowawaySig: { acceptsThrowaway: boolean };
      publicWritesOnSepolia: number;
    };
    expect(evidence.erc1271Pass).toBe(true);
    expect(evidence.neverUsedRealOwnerKey).toBe(true);
    expect(evidence.sameImplAsProduction).toBe(true);
    expect(evidence.productionHybridRejectsThrowawaySig.acceptsThrowaway).toBe(
      false,
    );
    expect(evidence.publicWritesOnSepolia).toBe(0);
  });
});
