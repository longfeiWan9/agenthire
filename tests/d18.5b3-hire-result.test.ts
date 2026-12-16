/**
 * D18.5-B3 — completed hire shows the stored Agent402 validation boolean.
 * Does not pay, sign, or call the network.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readJsonValidationOutcome } from "../src/ui/successive-hire-lifecycle.ts";
import { loadStoredSelfServiceCompletion } from "../src/ui/stored-self-service-hire.ts";

describe("D18.5-B3 stored JSON validation result", () => {
  it("keeps the paid response body on the live orchestration result", () => {
    const source = readFileSync(
      join(process.cwd(), "src/payment/execution-prep/self-service-paid-orchestration.ts"),
      "utf8",
    );
    expect(source).toMatch(/serviceBody: paid\.body/);
    const page = readFileSync(
      join(process.cwd(), "app/hire/prepare/page.tsx"),
      "utf8",
    );
    expect(page).toMatch(/AGENTHIRE_COMPLETED_HIRE_PREVIEW === "1"/);
  });

  it("displays the boolean stored on the completed hire", () => {
    const loaded = loadStoredSelfServiceCompletion(process.cwd());
    expect(loaded).not.toBeNull();
    const paidPath = join(
      process.cwd(),
      "docs/day18/evidence/d185b3/durable/self-service/hires/apphire_3dd555fe4396d743/live-paid-apphire:3dd555fe4396d743.json",
    );
    expect(existsSync(paidPath)).toBe(true);
    const paid = JSON.parse(readFileSync(paidPath, "utf8")) as { body: unknown };
    const outcome = readJsonValidationOutcome(paid.body);
    expect(outcome).not.toBeNull();
    expect(loaded!.summary.validationValid).toBe(outcome!.valid);
    expect(loaded!.summary.serviceLabel).toBe(outcome!.valid ? "true" : "false");
    expect(loaded!.summary.serviceLabel).not.toBe("Service succeeded");
  });
});
