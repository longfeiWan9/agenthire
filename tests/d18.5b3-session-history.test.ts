/**
 * Session History lists archived product snapshots plus a finished current
 * session, newest first. The still-active session stays off the list.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  disableMvpOfflineSession,
  enableMvpOfflineAutonomousSession,
  getMvpPublicSessionView,
} from "../src/payment/autonomous/eip3009-mvp-offline-session.ts";

describe("session history archives", () => {
  let root: string;
  const prevState = process.env.AGENTHIRE_EIP3009_STATE_DIR;
  const prevReal = process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "d185b3-history-"));
    process.env.AGENTHIRE_EIP3009_STATE_DIR = root;
    delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
  });

  afterEach(() => {
    if (prevState == null) delete process.env.AGENTHIRE_EIP3009_STATE_DIR;
    else process.env.AGENTHIRE_EIP3009_STATE_DIR = prevState;
    if (prevReal == null) delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    else process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = prevReal;
    rmSync(root, { recursive: true, force: true });
  });

  it("lists older sessions newest first and omits the active session", () => {
    enableMvpOfflineAutonomousSession({ budgetAtomic: 1000n });
    const first = getMvpPublicSessionView().record.sessionId!;
    enableMvpOfflineAutonomousSession({
      forceDisableFirst: true,
      budgetAtomic: 5000n,
    });
    const second = getMvpPublicSessionView().record.sessionId!;
    enableMvpOfflineAutonomousSession({
      forceDisableFirst: true,
      budgetAtomic: 10000n,
    });
    const active = getMvpPublicSessionView();
    expect(active.record.sessionId).toBeTruthy();
    expect(active.record.signerRuntimeStatus).not.toBe("disabled");
    expect(active.sessionHistory.map((row) => row.sessionId)).toEqual([
      second,
      first,
    ]);
    expect(active.sessionHistory.map((row) => row.sessionId)).not.toContain(
      active.record.sessionId,
    );
    expect(active.sessionHistory[0]?.approvedFundingExposureAtomic).toBe("5000");
    expect(active.sessionHistory[1]?.approvedFundingExposureAtomic).toBe("1000");
    expect(active.sessionHistory[0]?.networkLabel).toBe("Base Sepolia");

    disableMvpOfflineSession();
    const revoked = getMvpPublicSessionView();
    expect(revoked.sessionHistory.map((row) => row.sessionId)).toEqual([
      revoked.record.sessionId,
      second,
      first,
    ]);
    expect(revoked.sessionHistory[0]?.status).toBe("disabled");
    expect(revoked.sessionHistory[0]?.approvedFundingExposureAtomic).toBe(
      "10000",
    );
  });

  it("history and activity headings start collapsed", () => {
    const page = readFileSync(
      join(process.cwd(), "components/AutonomousPaymentsPage.tsx"),
      "utf8",
    );
    const start = page.indexOf("function FoldSection");
    const end = page.indexOf("export function AutonomousPaymentsPage");
    const fold = page.slice(start, end);
    expect(start).toBeGreaterThan(-1);
    expect(fold).toMatch(/useState\(false\)/);
    expect(fold).not.toMatch(/useState\(true\)/);
    expect(fold).toMatch(/aria-expanded=\{open\}/);
    expect(page).toMatch(/toggleTestId="ap-history-toggle"/);
    expect(page).toMatch(/toggleTestId="ap-activity-toggle"/);
    expect(page).toMatch(/title="Session History"/);
    expect(page).toMatch(/title="Spending Activity"/);
  });
});
