/**
 * D18.5-B3 — a completed mainnet autonomous hire leaves payment review.
 * Isolated. No hire, signature, or payment.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildDirectHireAutonomousCompletion,
  previewAutonomousSepoliaCompletion,
} from "../src/ui/direct-hire-autonomous-completion.ts";

function read(rel: string): string {
  return readFileSync(join(process.cwd(), rel), "utf8");
}

describe("mainnet autonomous completed card", () => {
  it("replaces payment review with the completed hire card", () => {
    const direct = read("components/DirectHirePrepare.tsx");
    expect(direct).toMatch(/CompletedHireCard/);
    expect(direct).toMatch(/setStage\("completed"\)/);
    expect(direct).toMatch(/stage === "payment-review" && result/);
    expect(direct).toMatch(/stage !== "form" && stage !== "completed"/);
    expect(direct).toMatch(/<h1>Prepare a Hire<\/h1>/);
    expect(direct).not.toMatch(/\{stage !== "completed" \? \(/);
    expect(direct).not.toMatch(/JSON validation result/);
    expect(direct).not.toMatch(/direct-hire-autonomous-result/);
    expect(direct).toMatch(/networkLabel: "Base Sepolia"/);
    expect(direct).toMatch(/data-testid="direct-hire-autonomous-completed"/);
    expect(direct).toMatch(/data-testid="hire-execute-hire"/);
    expect(direct).toMatch(/setCleared\(true\)/);
    expect(direct).toMatch(/setRawInputs\(\{\}\)/);
    expect(direct).toMatch(/router\.replace\(DIRECT_HIRE_FRESH_PATH\)/);
    expect(direct).toMatch(/function DirectHirePrepareEmpty/);
    expect(direct).toMatch(/data-testid="direct-hire-empty"/);
    const page = read("app/hire/prepare/page.tsx");
    expect(page).toMatch(/if \(!agent && !service\)/);
    expect(page).toMatch(/<DirectHirePrepareEmpty \/>/);
    const summaryAt = direct.indexOf('data-testid="direct-hire-summary"');
    const completedAt = direct.indexOf('data-testid="direct-hire-autonomous-completed"');
    const reviewAt = direct.indexOf('data-testid="direct-hire-payment-review"');
    expect(summaryAt).toBeGreaterThan(-1);
    expect(completedAt).toBeGreaterThan(summaryAt);
    expect(reviewAt).toBeGreaterThan(completedAt);
    const assistant = read("components/TaskConsole.tsx");
    const surface = read("components/HireCompletedSurface.tsx");
    expect(assistant).toMatch(/HireCompletedSurface/);
    expect(assistant).toMatch(/data-testid="hire-completed-result"/);
    expect(assistant).toMatch(/AI Assistant/);
    expect(assistant).toMatch(
      /proposalUiStage === "payment-review" && !assistantCompletion/,
    );
    expect(assistant).toMatch(
      /function startAnotherHire\(\) \{\s*window\.location\.assign\("\/"\);/,
    );
    expect(assistant).toMatch(/startAnotherHref="\/"/);
    expect(assistant).toMatch(/is-hire-completed/);
    expect(read("components/CompletedHireCard.tsx")).toMatch(
      /href=\{props\.startAnotherHref\}/,
    );
    expect(assistant).not.toMatch(
      /function startAnotherHire[\s\S]*walletSession\.disconnect/,
    );
    expect(surface).toMatch(/CompletedHireCard/);
    expect(surface).toMatch(/className="panel mock-browser-payment"/);
    expect(surface).toMatch(/data-testid="hire-execution-state"/);
    expect(read("components/BrowserWalletPaymentPanel.tsx")).toMatch(
      /<HireCompletedSurface/,
    );
    expect(read("components/DirectHirePrepare.tsx")).not.toMatch(
      /router\.push\("\/"\)/,
    );
    expect(read("components/DirectHirePrepare.tsx")).toMatch(
      /startAnotherHref="\/"/,
    );
    expect(read("components/DirectHirePrepare.tsx")).toMatch(
      /window\.location\.assign\("\/"\)/,
    );
  });

  it("shows the validation boolean, settlement, and transaction on success", () => {
    const built = buildDirectHireAutonomousCompletion({
      ok: true,
      serviceResult: { valid: true, errors: [] },
      explorerUrl: "https://basescan.org/tx/0xabc",
      verifiedOnChain: true,
      txHash: "0xabc",
      agent: "Agent402 #94639",
      service: "JSON validation",
      feeLabel: "0.001 USDC",
      networkLabel: "Base Mainnet",
    });
    expect(built).not.toBeNull();
    expect(built!.banner).toBe(
      "Hire completed — live Mainnet payment and settlement verified.",
    );
    expect(built!.summary.title).toBe("Hire completed");
    expect(built!.summary.tone).toBe("success");
    expect(built!.summary.serviceLabel).toBe("true");
    expect(built!.summary.settlementLabel).toBe("Verified");
    expect(built!.summary.networkLabel).toBe("Base Mainnet");
    expect(built!.summary.feeLabel).toBe("0.001 USDC");
    expect(built!.summary.explorerUrl).toBe("https://basescan.org/tx/0xabc");
    expect(built!.summary.definitiveSuccess).toBe(true);
  });

  it("does not call a settled card verified when the chain check is missing", () => {
    const built = buildDirectHireAutonomousCompletion({
      ok: true,
      serviceResult: { valid: false, errors: ["name"] },
      explorerUrl: null,
      verifiedOnChain: false,
      txHash: null,
      agent: "Agent402 #94639",
      service: "JSON validation",
      feeLabel: "0.001 USDC",
      networkLabel: "Base Mainnet",
    });
    expect(built!.summary.tone).toBe("warning");
    expect(built!.summary.serviceLabel).toBe("false");
    expect(built!.summary.settlementLabel).toBe(
      "Settlement verification unavailable or pending",
    );
    expect(built!.summary.explorerUrl).toBeNull();
    expect(built!.banner).not.toMatch(/verified\.$/);
  });

  it("uses the same card facts for a verified Sepolia block hire", () => {
    const built = previewAutonomousSepoliaCompletion();
    expect(built.banner).toBe(
      "Hire completed — service result and settlement verified.",
    );
    expect(built.summary.title).toBe("Hire completed");
    expect(built.summary.tone).toBe("success");
    expect(built.summary.networkLabel).toBe("Base Sepolia");
    expect(built.summary.serviceLabel).toBe(
      "Latest Base Sepolia block is 71164416.",
    );
    expect(built.summary.settlementLabel).toBe("Verified");
    expect(built.summary.explorerUrl).toMatch(/^https:\/\/sepolia\.basescan\.org\/tx\/0x/);
    expect(built.summary.agent).toBe("QuickNode");
  });
});
