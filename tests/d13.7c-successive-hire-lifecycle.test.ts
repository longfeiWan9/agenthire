/**
 * D13.7-C — Successive hire lifecycle (H1–H9) + wallet auto-bind.
 * OFFLINE_ONLY / ISOLATED / NO_LIVE_QUOTE / NO_REAL_PAYMENT / NO_PUSH
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildHireCompletionSummary,
  deriveHireUiSurfacePhase,
  readJsonValidationOutcome,
  shortenHexAddress,
  shouldShowActivePaymentReview,
  shouldShowHireProposal,
  shouldSuppressQuoteExpiryWarning,
  startAnotherHireAssistantNote,
} from "../src/ui/successive-hire-lifecycle.ts";

const REPO = process.cwd();

function read(path: string): string {
  return readFileSync(join(REPO, path), "utf8");
}

describe("D13.7-C successive hire lifecycle helpers (H1/H2/H5/H6)", () => {
  it("leaves active payment-review and proposal on terminal completion", () => {
    expect(
      deriveHireUiSurfacePhase({
        offlineOk: true,
        offlineKind: "offline-fixture",
      }),
    ).toBe("completed");
    expect(shouldShowActivePaymentReview("completed")).toBe(false);
    expect(shouldShowHireProposal("completed")).toBe(false);
    expect(shouldSuppressQuoteExpiryWarning("completed")).toBe(true);
    expect(shouldShowActivePaymentReview("active-review")).toBe(true);
    expect(shouldShowHireProposal("active-review")).toBe(true);
    expect(shouldSuppressQuoteExpiryWarning("active-review")).toBe(false);
  });

  it("does not conceal uncertain payment on incomplete settlement", () => {
    const summary = buildHireCompletionSummary({
      flags: {
        offlineOk: false,
        agent402: {
          ok: true,
          settlementVerified: false,
          serviceOk: true,
          explorerUrl: "https://basescan.org/tx/0xabc",
          settlementClass: "pending",
        },
      },
      agent: "Agent402 #94639",
      service: "JSON validation",
      feeLabel: "0.001 USDC",
      networkLabel: "Base Mainnet",
    });
    expect(summary).not.toBeNull();
    expect(summary!.definitiveSuccess).toBe(false);
    expect(summary!.uncertainPayment).toBe(true);
    expect(summary!.tone).toBe("warning");
    expect(summary!.title).toMatch(/settlement unresolved/i);
    expect(summary!.serviceLabel).toBe("Service succeeded");
    expect(summary!.validationValid).toBeNull();
  });

  it("shows the stored JSON validation boolean and does not invent one", () => {
    const passed = buildHireCompletionSummary({
      flags: {
        offlineOk: false,
        agent402: {
          ok: true,
          settlementVerified: true,
          serviceOk: true,
          settlementClass: "verified",
          validationValid: true,
          validationErrors: [],
        },
      },
      agent: "Agent402 #94639",
      service: "JSON validation",
      feeLabel: "0.001 USDC",
      networkLabel: "Base Mainnet",
    });
    expect(passed?.serviceLabel).toBe("true");
    expect(passed?.validationValid).toBe(true);
    expect(passed?.settlementLabel).toBe("Verified");
    expect(passed?.definitiveSuccess).toBe(true);

    const failed = buildHireCompletionSummary({
      flags: {
        offlineOk: false,
        agent402: {
          ok: true,
          settlementVerified: true,
          serviceOk: true,
          validationValid: false,
          validationErrors: [{ message: "name must be a string" }],
        },
      },
      agent: "Agent402 #94639",
      service: "JSON validation",
      networkLabel: "Base Mainnet",
    });
    expect(failed?.serviceLabel).toBe("false");
    expect(failed?.validationValid).toBe(false);
    expect(failed?.definitiveSuccess).toBe(true);
    expect(readJsonValidationOutcome({ ok: true })).toBeNull();
    expect(readJsonValidationOutcome({ valid: false, errors: [] })?.valid).toBe(
      false,
    );
  });

  it("builds offline completed summary without claiming live settlement", () => {
    const summary = buildHireCompletionSummary({
      flags: { offlineOk: true, offlineKind: "offline-fixture" },
      agent: "Agent402 #94639",
      service: "JSON validation",
      feeLabel: "0.001 USDC",
      networkLabel: "Base Mainnet",
      cryptoVerified: true,
      settlementSource: "fixture",
    });
    expect(summary?.offline).toBe(true);
    expect(summary?.definitiveSuccess).toBe(true);
    expect(summary?.uncertainPayment).toBe(false);
    expect(summary?.settlementLabel).toMatch(/offline/i);
  });

  it("shortens addresses for compact typography (H7)", () => {
    expect(
      shortenHexAddress("0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0"),
    ).toBe("0xaBF4…a9D0");
    expect(shortenHexAddress(null)).toBe("—");
  });

  it("Start Another Hire note keeps continuity without auto-purchase (H3/H4)", () => {
    const note = startAnotherHireAssistantNote({
      agentKept: "Agent402",
      walletConnected: true,
    });
    expect(note).toMatch(/Ready for another hire/i);
    expect(note).toMatch(/not.*purchased automatically|nothing will be purchased/i);
    expect(note).toMatch(/Wallet remains connected/i);
    expect(note).toMatch(/Agent402/);
  });
});

describe("D13.7-C product wiring (H1–H9 + auto-bind)", () => {
  it("wires CompletedHireCard, Start Another Hire, and leaves payment-review", () => {
    const panel = read("components/BrowserWalletPaymentPanel.tsx");
    const task = read("components/TaskConsole.tsx");
    const completed = read("components/CompletedHireCard.tsx");
    const paymentCard = read("components/PaymentReviewCard.tsx");
    const lifecycle = read("src/ui/successive-hire-lifecycle.ts");

    expect(lifecycle).toMatch(/deriveHireUiSurfacePhase/);
    expect(lifecycle).toMatch(/shouldSuppressQuoteExpiryWarning/);
    expect(completed).toMatch(/start-another-hire/);
    expect(completed).toMatch(/completed-hire-card/);
    expect(completed).toMatch(/completed-hire-uncertain-payment/);
    expect(completed).toMatch(/PaymentReviewFacts/);
    expect(completed).toMatch(/completed-hire-service-result/);
    expect(panel).toMatch(/CompletedHireCard/);
    expect(panel).toMatch(/showActivePaymentReview/);
    expect(panel).toMatch(/onStartAnotherHire/);
    expect(panel).toMatch(/Loading your payment quote/);
    expect(panel).toMatch(/never\s+signs or pays on its own/i);
    expect(panel).not.toMatch(/autoAuthorize\s*\(/);
    expect(task).toMatch(/startAnotherHire/);
    expect(task).toMatch(/paymentSessionKey/);
    expect(task).toMatch(/hireSurfacePhase/);
    expect(task).toMatch(/shouldShowHireProposal/);
    expect(paymentCard).toMatch(/CopyableCompactAddress/);
    expect(paymentCard).toMatch(/suppressExpiryWarning/);
    expect(paymentCard).toMatch(/payment-review-compact/);
    expect(read("app/globals.css")).toMatch(
      /\.payment-review-card\s+\.hire-review-meta\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1\.5fr\)\s+minmax\(0,\s*1fr\)/s,
    );
  });

  it("keeps wallet session separate from hire reset (H5)", () => {
    const task = read("components/TaskConsole.tsx");
    expect(task).toMatch(/startAnotherHire/);
    // Must not disconnect header wallet on Start Another Hire.
    expect(task).not.toMatch(
      /function startAnotherHire[\s\S]*walletSession\.disconnect/,
    );
    expect(task).toMatch(/WalletSessionProvider/);
  });
});
