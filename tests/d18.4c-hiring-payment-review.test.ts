/**
 * D18.4-C focused tests — payment mode wiring, Execute Hire, session warnings.
 * Deterministic / offline. Zero LLM. Zero payment. Zero signing.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  paymentAvailabilityForHireServiceKind,
  paymentAvailabilityForIdentity,
  paymentAvailabilityForPathKind,
} from "../src/ui/service-payment-availability.ts";

const REPO = process.cwd();
const AGENT402_KEY =
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639";
const QUICKNODE_KEY = "independent-x402/quicknode/0g-galileo";

function read(rel: string): string {
  return readFileSync(join(REPO, rel), "utf8");
}

describe("D18.4-C capability matrix (C-T19/C-T20/C-T45)", () => {
  it("C-T19 Agent402 Mainnet supports manual and autonomous payment", () => {
    const a = paymentAvailabilityForIdentity(AGENT402_KEY);
    expect(a.manualPayment).toBe(true);
    expect(a.autonomousPayment).toBe(true);
    expect(paymentAvailabilityForPathKind("agent402-draft").manualPayment).toBe(
      true,
    );
    expect(
      paymentAvailabilityForHireServiceKind("json-validation").autonomousPayment,
    ).toBe(true);
  });

  it("C-T20 QuickNode Sepolia supports manual and autonomous payment", () => {
    const q = paymentAvailabilityForIdentity(QUICKNODE_KEY);
    expect(q.manualPayment).toBe(true);
    expect(q.autonomousPayment).toBe(true);
    expect(
      paymentAvailabilityForHireServiceKind("quicknode-block-number")
        .manualPayment,
    ).toBe(true);
    expect(
      paymentAvailabilityForIdentity(
        "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639",
      ).autonomousPayment,
    ).toBe(true);
  });
});

describe("D18.4-C manual defect wiring (C-T01–C-T03, C-T09, C-T29–C-T31)", () => {
  it("C-T29 Execute Hire is the common label; autonomous-session label removed from product CTA", () => {
    const task = read("components/TaskConsole.tsx");
    const panel = read("components/BrowserWalletPaymentPanel.tsx");
    const direct = read("components/DirectHirePrepare.tsx");
    expect(task).toMatch(/Execute Hire/);
    expect(task).toMatch(/hire-execute-hire/);
    expect(task).toMatch(/runExecuteHire/);
    expect(panel).toMatch(/Execute Hire/);
    expect(direct).toMatch(/Execute Hire/);
    // Product CTA must not hard-label autonomous-only execute copy.
    expect(task).not.toMatch(
      />Execute with autonomous session</,
    );
  });

  it("C-T02/C-T30 manual never silently invokes autonomous handler", () => {
    const task = read("components/TaskConsole.tsx");
    expect(task).toMatch(/paymentMode === "manual"/);
    expect(task).toMatch(/Autonomous execution is blocked while Pay manually/);
    expect(task).toMatch(/manualSupported=\{demoIntent\.paymentMethods\.includes\("manual"\)\}/);
    expect(task).not.toMatch(/Manual payment is not supported for this QuickNode/);
  });

  it("C-T03 QuickNode manual payment is offered on direct hire", () => {
    const direct = read("components/DirectHirePrepare.tsx");
    const routing = read("src/ui/execute-hire-routing.ts");
    expect(direct).toMatch(/manualSupported=\{payCapability\.manualPayment\}/);
    expect(direct).toMatch(/autonomousSupported=\{payCapability\.autonomousPayment\}/);
    expect(direct).toMatch(/QuickNodeWalletPayment/);
    expect(direct).toMatch(/decideExecuteHireRoute/);
    expect(routing).toMatch(/Manual payment is not available for this service/);
    expect(routing).not.toMatch(/not supported for this QuickNode/);
  });

  it("C-T09 blocked execute shows a visible reason (no silent no-op)", () => {
    const panel = read("components/BrowserWalletPaymentPanel.tsx");
    const direct = read("components/DirectHirePrepare.tsx");
    expect(panel).toMatch(/hire-execute-blocked-reason/);
    expect(panel).toMatch(/No payment will be sent until you confirm a fresh quote/);
    expect(direct).toMatch(/hire-execute-blocked-reason/);
  });
});

describe("D18.4-C session warnings (C-T24)", () => {
  it("session strip is gated and owned by HirePaymentChoice below method selection", () => {
    const choice = read("components/HirePaymentChoice.tsx");
    const strip = read("components/HireSessionContextStrip.tsx");
    const direct = read("components/DirectHirePrepare.tsx");
    const task = read("components/TaskConsole.tsx");
    expect(choice).toMatch(/HireSessionContextStrip/);
    expect(choice).toMatch(/productMode === "autonomous"/);
    expect(strip).toMatch(/visible !== false/);
    expect(strip).toMatch(/No active payment session/);
    // Must not mount the strip above the choice in DirectHirePrepare / TaskConsole.
    expect(direct).not.toMatch(/HireSessionContextStrip/);
    expect(task).not.toMatch(/HireSessionContextStrip/);
  });

  it("manualSupported can disable Pay manually", () => {
    const choice = read("components/HirePaymentChoice.tsx");
    expect(choice).toMatch(/manualSupported/);
    expect(choice).toMatch(/manual-unavailable-reason/);
    expect(choice).toMatch(/data-supported=\{String\(manualEnabled\)\}/);
  });
});

describe("D18.4-C Review Hire + Payment Review (C-T14/C-T17/C-T18/C-T22)", () => {
  it("C-T14 Review Hire shows Service API with copy", () => {
    const card = read("components/HireProposalCard.tsx");
    const display = read("src/ui/payment-review-display.ts");
    expect(card).toMatch(/hire-proposal-service-api/);
    expect(card).toMatch(/Service API/);
    expect(card).toMatch(/Continue to Payment/);
    expect(display).toMatch(/serviceApiFromView/);
    expect(display).toMatch(/POST \/api\/json-validate/);
  });

  it("C-T17/C-T18 Payment Review distinguishes estimate vs exact and collapses details", () => {
    const card = read("components/PaymentReviewCard.tsx");
    expect(card).toMatch(/payment-review-amount-hero/);
    expect(card).toMatch(/payment-review-details/);
    expect(card).toMatch(/Exact current quote|Estimate — not a fresh quote/);
    expect(card).toMatch(/<details/);
  });
});
