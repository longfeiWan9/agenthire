/**
 * D18.5-B3 — Autonomous wizard must not treat a missing session record as a
 * closed Category B gate when realOpsEnabled is known true (terminal/fresh setup).
 * Isolated / no live network / no secrets.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("D18.5-B3 autonomous wizard gate wiring", () => {
  it("passes realOpsEnabled into the wizard even when view is omitted for terminal sessions", () => {
    const page = readFileSync(
      join(process.cwd(), "components/AutonomousPaymentsPage.tsx"),
      "utf8",
    );
    expect(page).toMatch(/realOpsEnabled=\{view\?\.realOpsEnabled === true\}/);
    expect(page).toMatch(/view=\{showAsCurrent \? view : null\}/);
  });

  it("wizard treats props.realOpsEnabled as sufficient for liveOpsReady", () => {
    const wizard = readFileSync(
      join(process.cwd(), "components/AutonomousSetupWizard.tsx"),
      "utf8",
    );
    expect(wizard).toMatch(/readonly realOpsEnabled\?: boolean/);
    expect(wizard).toMatch(
      /props\.realOpsEnabled === true \|\| props\.view\?\.realOpsEnabled === true/,
    );
    // Production unavailable must still require live ops off — not merely a null view
    expect(wizard).toMatch(
      /const autonomousUnavailable = !liveOpsReady && !devSurface/,
    );
  });

  it("REAL_SESSION_OPS remains the server capability gate (Category B)", () => {
    const session = readFileSync(
      join(
        process.cwd(),
        "src/payment/autonomous/eip3009-mvp-offline-session.ts",
      ),
      "utf8",
    );
    expect(session).toMatch(
      /process\.env\.AGENTHIRE_MVP_REAL_SESSION_OPS === "YES"/,
    );
    expect(session).toMatch(/realOpsEnabled: realOpsEnabled\(\)/);
  });
});
