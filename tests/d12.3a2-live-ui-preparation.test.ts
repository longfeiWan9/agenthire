/**
 * D12.3-A2 — Live UI path preparation (beyond fixture; gate closed).
 * NO_REAL_WALLET_SIGNING / NO_PAID_REQUEST / GATE_CLOSED
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  LIVE_UI_PATH_STEP_COUNT,
  LIVE_UI_PATH_STEPS,
  assessLiveUiPath,
  validateLiveJamboQuoteForUi,
} from "../src/payment/execution-prep/index.ts";
import { JAMBO_SEPOLIA_SMOKE_SCOPE } from "../src/payment/execution-prep/experimental-permission.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";
import { actionAssessLiveBrowserX402UiPath } from "../src/ui/browser-x402-actions.ts";

const envelope = JSON.parse(
  readFileSync(
    join(
      process.cwd(),
      "docs/day9/evidence/d92a/d92a-jambo-unpaid-challenge.payment-required.decoded.json",
    ),
    "utf8",
  ),
) as PaymentRequiredEnvelope;

describe("D12.3-A2 A — live UI path steps 1–16 wired beyond fixture", () => {
  it("exports exactly 16 wired steps none fixture-only", () => {
    expect(LIVE_UI_PATH_STEP_COUNT).toBe(16);
    expect(LIVE_UI_PATH_STEPS).toHaveLength(16);
    for (const step of LIVE_UI_PATH_STEPS) {
      expect(step.wired).toBe(true);
      expect(step.fixtureOnly).toBe(false);
      expect(step.modulePath.length).toBeGreaterThan(0);
    }
    expect(LIVE_UI_PATH_STEPS.filter((s) => s.stageBRequired)).toHaveLength(4);
  });

  it("assessLiveUiPath proves beyondFixture with authorize disabled", () => {
    const assessment = assessLiveUiPath({ envelope });
    expect(assessment.beyondFixture).toBe(true);
    expect(assessment.fixtureOnly).toBe(false);
    expect(assessment.allStepsWired).toBe(true);
    expect(assessment.authorizeDisabled).toBe(true);
    expect(assessment.gateOpen).toBe(false);
    expect(assessment.optionBActive).toBe(false);
    expect(assessment.liveBuyerReady).toBe(false);
    expect(assessment.stageBBlocked).toBe(true);
    expect(assessment.paymentReady).toBe(false);
    expect(assessment.quote?.ok).toBe(true);
    expect(assessment.quote?.amountAtomic).toBe(
      JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic,
    );
  });
});

describe("D12.3-A2 D — quote / wire / amount validation", () => {
  it("accepts 1000 atomic with wire echo", () => {
    const quote = validateLiveJamboQuoteForUi(envelope);
    expect(quote.ok).toBe(true);
    expect(quote.stop).toBe(false);
    expect(quote.amountMatchesScope).toBe(true);
    expect(quote.amountAtomic).toBe("1000");
    expect(quote.wirePayToMatchesChallenge).toBe(true);
    expect(quote.wireAssetMatchesChallenge).toBe(true);
    expect(quote.wirePayTo).toBe(String(envelope.accepts[0]!.payTo));
    expect(quote.wireAsset).toBe(String(envelope.accepts[0]!.asset));
  });

  it("STOP when amount ≠ 1000 atomic", () => {
    const bad: PaymentRequiredEnvelope = {
      ...envelope,
      accepts: [
        {
          ...envelope.accepts[0]!,
          amount: "1001",
        },
      ],
    };
    const quote = validateLiveJamboQuoteForUi(bad);
    expect(quote.ok).toBe(false);
    expect(quote.stop).toBe(true);
    expect(quote.amountMatchesScope).toBe(false);
  });
});

describe("D12.3-A2 server action live UI assess", () => {
  it("actionAssessLiveBrowserX402UiPath never signs or pays", async () => {
    const result = await actionAssessLiveBrowserX402UiPath({
      envelope,
      walletConnected: true,
      jamboNetworkReady: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.actionName).toBe("actionAssessLiveBrowserX402UiPath");
    expect(result.beyondFixture).toBe(true);
    expect(result.authorizeDisabled).toBe(true);
    expect(result.livePayment).toBe(false);
    expect(result.signed).toBe(false);
    expect(result.assessment.stepCount).toBe(16);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
  });

  it("rejects untrusted live overrides", async () => {
    const result = await actionAssessLiveBrowserX402UiPath({
      envelope,
      // @ts-expect-error intentional untrusted flag
      enableLive: true,
    });
    expect(result.ok).toBe(false);
  });
});

describe("D12.3-A2 panel live-path wiring", () => {
  it("BrowserWalletPaymentPanel exposes live UI path hooks", () => {
    const panel = readFileSync(
      join(process.cwd(), "components/BrowserWalletPaymentPanel.tsx"),
      "utf8",
    );
    expect(panel).toMatch(/data-live-ui-path-wired="true"/);
    expect(panel).toMatch(/data-beyond-fixture="true"/);
    expect(panel).toMatch(/architecture-a-live-ui-path-gated/);
    expect(panel).toMatch(/actionAssessLiveBrowserX402UiPath/);
    expect(panel).toMatch(/browser-wallet-live-path-assess/);
    expect(panel).toMatch(/Authorize payment/);
    expect(panel).toMatch(/confirm fresh terms first|unavailable/);
    expect(panel).toMatch(/browser-wallet-po-connect-instructions/);
  });
});
