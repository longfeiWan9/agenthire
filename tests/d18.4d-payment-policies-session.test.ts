/**
 * D18.4-D focused tests — Payment Policies empty state, duration, network.
 * Zero LLM / paid / signing / funding.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MVP_ALLOWED_DURATION_MINUTES,
  MVP_MAX_DURATION_MINUTES,
  parseDurationMinutes,
  resolveActivationTtlSec,
} from "../src/payment/autonomous/mvp-session-duration.ts";

const REPO = process.cwd();
function read(rel: string): string {
  return readFileSync(join(REPO, rel), "utf8");
}

describe("D18.4-D duration enforcement (D-T21–D-T24)", () => {
  it("accepts 15/30/45/60 and maps to seconds", () => {
    for (const m of MVP_ALLOWED_DURATION_MINUTES) {
      const r = parseDurationMinutes(m);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.seconds).toBe(m * 60);
    }
  });

  it("rejects over 60 and unsupported values", () => {
    expect(parseDurationMinutes(61).ok).toBe(false);
    expect(parseDurationMinutes(20).ok).toBe(false);
    expect(parseDurationMinutes(0).ok).toBe(false);
    expect(parseDurationMinutes("abc").ok).toBe(false);
    expect(MVP_MAX_DURATION_MINUTES).toBe(60);
  });

  it("resolveActivationTtlSec falls back to 3600 for legacy null", () => {
    expect(resolveActivationTtlSec(null)).toBe(3600);
    expect(resolveActivationTtlSec(1800)).toBe(1800);
    expect(resolveActivationTtlSec(9999)).toBe(3600);
  });
});

describe("D18.4-D empty current session (D-T01/D-T02)", () => {
  it("does not fall back overview budget to 1000 / 0.001", () => {
    const page = read("components/AutonomousPaymentsPage.tsx");
    expect(page).not.toMatch(/: \"1000\"/);
    expect(page).toMatch(/No active session/);
    expect(page).toMatch(/Create Payment Session/);
    expect(page).toMatch(/emptyCurrent/);
    expect(page).toMatch(/\"—\"/);
  });

  it("does not fake 60 minutes for empty state", () => {
    const page = read("components/AutonomousPaymentsPage.tsx");
    expect(page).not.toMatch(/return \"60 minutes\"/);
    // Duration renders only for a current session; empty state has no fake clock.
    expect(page).toMatch(/showAsCurrent \? \(/);
    expect(page).toMatch(/ap-empty-session-copy/);
    expect(page).not.toMatch(/emptyCurrent \? "60/);
  });
});

describe("D18.4-D network + duration UI (D-T18/D-T19)", () => {
  it("wizard exposes Sepolia selectable and Mainnet disabled", () => {
    const wiz = read("components/AutonomousSetupWizard.tsx");
    expect(wiz).toMatch(/ap-network-sepolia/);
    expect(wiz).toMatch(/ap-network-mainnet/);
    expect(wiz).toMatch(/Base Mainnet/);
    expect(wiz).toMatch(/Base Sepolia/);
    expect(wiz).toMatch(
      /aria-label=\"Base Mainnet — Autonomous payments are not currently supported\"/,
    );
    expect(wiz).not.toMatch(
      /<span>\s*Autonomous payments are not currently supported\s*<\/span>/,
    );
    expect(wiz).not.toMatch(/<span>Test network \(supported\)<\/span>/);
    expect(wiz).toMatch(/ap-wizard-duration/);
    expect(wiz).toMatch(/durationMinutes/);
    expect(wiz).toMatch(/Review Session/);
    expect(wiz).toMatch(/Configure/);
    expect(wiz).toMatch(/\["Fund"\]|"Fund"/);
    expect(wiz).toMatch(/Activate/);
    expect(wiz).toMatch(/aria-current=\{step === n \? \"step\" : undefined\}/);
    expect(wiz).not.toMatch(/ap-step-index/);
    expect(wiz).not.toMatch(/aria-hidden=\"true\"\>\s*\{n\}\s*</);
    // Review Session must not create/fund by itself.
    expect(wiz).toMatch(/configurePhase/);
    expect(wiz).toMatch(/setConfigurePhase\(\"review\"\)/);
  });
});

describe("D18.4-D details + history + pending hire (D-T28/D-T33/D-T42)", () => {
  it("shortens ids and copies full values", () => {
    const page = read("components/AutonomousPaymentsPage.tsx");
    expect(page).toMatch(/shortenId|shortenAddress/);
    expect(page).toMatch(/ap-copy-session-id/);
    expect(page).toMatch(/ap-copy-session-address/);
    expect(page).toMatch(/sepolia\.basescan\.org\/address/);
    expect(page).toMatch(/spending-policies-history/);
    expect(page).toMatch(/ap-return-to-hire/);
  });

  it("direct hire persists pending snapshot before Policies", () => {
    const direct = read("components/DirectHirePrepare.tsx");
    expect(direct).toMatch(/PENDING_HIRE_STORAGE_KEY/);
    expect(direct).toMatch(/sessionStorage\.setItem/);
  });
});

describe("D18.4-D activation TTL wiring (D-T22)", () => {
  it("create stores activationTtlSec and activate uses resolveActivationTtlSec", () => {
    const offline = read("src/payment/autonomous/eip3009-mvp-offline-session.ts");
    const live = read("src/payment/autonomous/mvp-live-autonomous-hire.ts");
    const actions = read("src/ui/eip3009-mvp-actions.ts");
    expect(offline).toMatch(/activationTtlSec/);
    expect(offline).toMatch(/resolveActivationTtlSec\(record\.activationTtlSec\)/);
    expect(live).toMatch(/resolveActivationTtlSec\(record\.activationTtlSec\)/);
    expect(actions).toMatch(/durationMinutes/);
  });
});
