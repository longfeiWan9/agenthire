/**
 * D18.5-B3 — a completed mainnet autonomous hire leaves payment review.
 * Isolated. No hire, signature, or payment.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildDirectHireAutonomousCompletion } from "../src/ui/direct-hire-autonomous-completion.ts";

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
    expect(direct).not.toMatch(/JSON validation result/);
    expect(direct).toMatch(/data-testid="direct-hire-autonomous-completed"/);
    expect(direct).toMatch(/data-testid="hire-execute-hire"/);
    const completedAt = direct.indexOf('data-testid="direct-hire-autonomous-completed"');
    const reviewAt = direct.indexOf('data-testid="direct-hire-payment-review"');
    expect(completedAt).toBeGreaterThan(-1);
    expect(reviewAt).toBeGreaterThan(completedAt);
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
});
