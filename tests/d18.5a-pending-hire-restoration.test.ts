/**
 * D18.5-A pending-hire restoration wiring (A-R*).
 * Source + persistence contract checks; browser round-trip is separate evidence.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = process.cwd();
function read(rel: string): string {
  return readFileSync(join(REPO, rel), "utf8");
}

describe("D18.5-A pending-hire restoration contracts", () => {
  it("A-R01/A-R02/A-R03: direct hire persists snapshot and Policies exposes Return to Hire", () => {
    const direct = read("components/DirectHirePrepare.tsx");
    const page = read("components/AutonomousPaymentsPage.tsx");
    expect(direct).toMatch(/PENDING_HIRE_STORAGE_KEY/);
    expect(direct).toMatch(/sessionStorage\.setItem/);
    expect(page).toMatch(/PENDING_HIRE_STORAGE_KEY/);
    expect(page).toMatch(/sessionStorage\.getItem/);
    expect(page).toMatch(/ap-return-to-hire/);
    expect(page).toMatch(/resume=1/);
  });

  it("A-R04: TaskConsole persists pending hire for AI-assisted restoration", () => {
    const task = read("components/TaskConsole.tsx");
    expect(task).toMatch(/PENDING_HIRE_STORAGE_KEY/);
    expect(task).toMatch(/sessionStorage\.setItem/);
    expect(task).toMatch(/sessionStorage\.getItem/);
  });

  it("A-R12: Return to Hire does not invoke payment/signing/funding actions", () => {
    const page = read("components/AutonomousPaymentsPage.tsx");
    // Return link is an <a href=...> — no actionMvp* in the return handler block.
    expect(page).toMatch(/ap-return-to-hire-link/);
    expect(page).toMatch(/Return to Hire/);
    const returnSlice = page.slice(
      page.indexOf("ap-return-to-hire"),
      page.indexOf("ap-return-to-hire") + 1200,
    );
    expect(returnSlice).not.toMatch(/actionMvpEnableAutonomous/);
    expect(returnSlice).not.toMatch(/actionMvpMockFund/);
    expect(returnSlice).not.toMatch(/actionMvpActivate/);
    expect(returnSlice).not.toMatch(/AGENTHIRE_MVP_PAID_X402/);
  });
});
