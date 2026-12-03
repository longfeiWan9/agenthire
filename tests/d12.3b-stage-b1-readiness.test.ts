/**
 * D12.3-B Stage B1 — Live UI handler chain + one-shot binding (gate closed).
 * NO_REAL_WALLET_SIGNING / NO_EXECUTABLE_LIVE_PAYMENT_AUTHORIZATION /
 * NO_PAID_REQUEST / GATE_CLOSED
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  LIVE_UI_HANDLER_CHAIN,
  LIVE_UI_HANDLER_CHAIN_IDS,
  prepareOneShotPermissionBinding,
  proveLiveUiHandlerChain,
} from "../src/payment/execution-prep/index.ts";
import { JAMBO_SEPOLIA_SMOKE_SCOPE } from "../src/payment/execution-prep/experimental-permission.ts";
import {
  actionProveLiveBrowserX402HandlerChain,
} from "../src/ui/browser-x402-actions.ts";

describe("D12.3-B1 A — handler chain beyond assessor", () => {
  it("exports 7 live handler links (Authorize→…→live transport)", () => {
    expect(LIVE_UI_HANDLER_CHAIN_IDS).toHaveLength(7);
    expect(LIVE_UI_HANDLER_CHAIN).toHaveLength(7);
    expect(LIVE_UI_HANDLER_CHAIN.map((h) => h.id)).toEqual([
      "authorize",
      "prep",
      "typed-data",
      "wallet",
      "complete",
      "sdk-resume",
      "live-transport",
    ]);
    for (const link of LIVE_UI_HANDLER_CHAIN) {
      expect(link.beyondAssessor).toBe(true);
      expect(link.present).toBe(true);
      expect(link.handlerSymbol.length).toBeGreaterThan(0);
    }
  });

  it("proveLiveUiHandlerChain exercises real handlers without real wallet", async () => {
    const proof = await proveLiveUiHandlerChain();
    expect(proof.beyondAssessor).toBe(true);
    expect(proof.assessorAlone).toBe(false);
    expect(proof.allHandlersPresent).toBe(true);
    expect(proof.authorizeDisabled).toBe(true);
    expect(proof.liveTransportRefusesClosedGate).toBe(true);
    expect(proof.guardedLiveBuyerRefusesClosedGate).toBe(true);
    expect(proof.sharedBridgeOfflineProof.ran).toBe(true);
    expect(proof.sharedBridgeOfflineProof.cryptoVerified).toBe(true);
    expect(proof.sharedBridgeOfflineProof.realWalletUsed).toBe(false);
    expect(proof.realWalletTypedDataIssued).toBe(false);
    expect(proof.signatureRequested).toBe(false);
    expect(proof.signed).toBe(false);
    expect(proof.paid).toBe(false);
    expect(proof.gateOpen).toBe(false);
    expect(proof.optionBActive).toBe(false);
    expect(proof.paymentReady).toBe(false);
    expect(proof.stageB1Ready).toBe(true);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
  });
});

describe("D12.3-B1 D — one-shot permission binding prepared inactive", () => {
  it("prepares draft fingerprint with gate closed and experimental inactive", () => {
    const binding = prepareOneShotPermissionBinding({
      quoteAmountAtomic: JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic,
      wirePayTo: "0x2B7B74C4d8d3B4f6c6f5F01b0c2d9b0b2b2d8C3A",
      wireAsset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      quoteTimestampIso: "2026-12-03T10:00:00.000Z",
    });
    expect(binding.prepared).toBe(true);
    expect(binding.active).toBe(false);
    expect(binding.gateOpen).toBe(false);
    expect(binding.optionBActive).toBe(false);
    expect(binding.experimentalActive).toBe(false);
    expect(binding.experimentalAllowed).toBe(false);
    expect(binding.paymentReady).toBe(false);
    expect(binding.activateRequires).toBe("STAGE_B2_PO_AUTH");
    expect(binding.draftApprovalFingerprint).toHaveLength(64);
    expect(binding.scope.maxAttempts).toBe(1);
    expect(binding.scope.amountAtomic).toBe("1000");
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
  });

  it("refuses amount ≠ 1000 atomic", () => {
    expect(() =>
      prepareOneShotPermissionBinding({
        quoteAmountAtomic: "1001",
        wirePayTo: "0x2B7B74C4d8d3B4f6c6f5F01b0c2d9b0b2b2d8C3A",
        wireAsset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
        quoteTimestampIso: "2026-12-03T10:00:00.000Z",
      }),
    ).toThrow(/refuses amount/);
  });
});

describe("D12.3-B1 server action handler-chain proof", () => {
  it("actionProveLiveBrowserX402HandlerChain never signs/pays/real-wallet", async () => {
    const result = await actionProveLiveBrowserX402HandlerChain({});
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.actionName).toBe("actionProveLiveBrowserX402HandlerChain");
    expect(result.beyondAssessor).toBe(true);
    expect(result.assessorAlone).toBe(false);
    expect(result.authorizeDisabled).toBe(true);
    expect(result.realWalletTypedDataIssued).toBe(false);
    expect(result.signatureRequested).toBe(false);
    expect(result.livePayment).toBe(false);
    expect(result.signed).toBe(false);
    expect(result.proof.handlerCount).toBe(7);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
  });

  it("rejects untrusted live overrides", async () => {
    const result = await actionProveLiveBrowserX402HandlerChain({
      openGate: true,
    });
    expect(result.ok).toBe(false);
  });
});

describe("D12.3-B1 panel handler-chain wiring", () => {
  it("BrowserWalletPaymentPanel exposes handler-chain proof hooks", () => {
    const panel = readFileSync(
      join(process.cwd(), "components/BrowserWalletPaymentPanel.tsx"),
      "utf8",
    );
    expect(panel).toMatch(/data-beyond-assessor="true"/);
    expect(panel).toMatch(/data-handler-chain-wired="true"/);
    expect(panel).toMatch(/actionProveLiveBrowserX402HandlerChain/);
    expect(panel).toMatch(/browser-wallet-handler-chain-prove/);
    expect(panel).toMatch(/Authorize payment/);
    expect(panel).toMatch(/confirm fresh terms first|unavailable/);
    expect(panel).toMatch(/data-po-wallet-connect="accepted"/);
    expect(panel).toMatch(/PO wallet connect: ACCEPTED/);
  });
});
