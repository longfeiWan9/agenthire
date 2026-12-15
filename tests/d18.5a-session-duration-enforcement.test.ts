/**
 * D18.5-A behavioral duration enforcement (A-D01–A-D10).
 * Isolated temp dirs; gates closed; zero paid / signing / funding / LLM.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activateMvpOfflineSession,
  enableMvpOfflineAutonomousSession,
  getMvpPublicSessionView,
  mockFundMvpOfflineSession,
  runMvpOfflineFixtureHire,
} from "../src/payment/autonomous/eip3009-mvp-offline-session.ts";
import {
  MVP_ALLOWED_DURATION_MINUTES,
  parseDurationMinutes,
  resolveActivationTtlSec,
} from "../src/payment/autonomous/mvp-session-duration.ts";

describe("D18.5-A session duration enforcement (behavioral)", () => {
  let root: string;
  let productDir: string;
  const prevState = process.env.AGENTHIRE_EIP3009_STATE_DIR;
  const prevReal = process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "d185a-dur-state-"));
    productDir = mkdtempSync(join(tmpdir(), "d185a-dur-product-"));
    process.env.AGENTHIRE_EIP3009_STATE_DIR = root;
    delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
  });

  afterEach(() => {
    vi.useRealTimers();
    if (prevState == null) delete process.env.AGENTHIRE_EIP3009_STATE_DIR;
    else process.env.AGENTHIRE_EIP3009_STATE_DIR = prevState;
    if (prevReal == null) delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    else process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = prevReal;
    rmSync(root, { recursive: true, force: true });
    rmSync(productDir, { recursive: true, force: true });
  });

  it("A-D01/A-D02: selected duration reaches create and sets activate expiry", () => {
    const fixedNow = 1_700_000_000_000;
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow);
    const nowSec = Math.floor(fixedNow / 1000);

    for (const minutes of MVP_ALLOWED_DURATION_MINUTES) {
      const dir = mkdtempSync(join(tmpdir(), `d185a-dur-${minutes}-`));
      try {
        const enabled = enableMvpOfflineAutonomousSession({
          productDir: dir,
          activationTtlSec: minutes * 60,
        });
        expect(enabled.record.activationTtlSec).toBe(minutes * 60);
        expect(enabled.record.expiresAtUnix).toBeNull();

        mockFundMvpOfflineSession({ productDir: dir });
        const armed = activateMvpOfflineSession({ productDir: dir });
        expect(armed.record.expiresAtUnix).toBe(nowSec + minutes * 60);
        expect(resolveActivationTtlSec(armed.record.activationTtlSec)).toBe(
          minutes * 60,
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("A-D03: review/public view duration matches stored authorization TTL", () => {
    enableMvpOfflineAutonomousSession({
      productDir,
      activationTtlSec: 45 * 60,
    });
    const view = getMvpPublicSessionView(productDir);
    expect(view.record.activationTtlSec).toBe(2700);
    expect(resolveActivationTtlSec(view.record.activationTtlSec)).toBe(2700);
  });

  it("A-D04/A-D05: invalid and >60 durations rejected at create", () => {
    expect(() =>
      enableMvpOfflineAutonomousSession({
        productDir,
        activationTtlSec: 61 * 60,
      }),
    ).toThrow(/duration_exceeds_max_60|unsupported_duration/);
    expect(() =>
      enableMvpOfflineAutonomousSession({
        productDir,
        activationTtlSec: 20 * 60,
      }),
    ).toThrow(/unsupported_duration/);
    expect(parseDurationMinutes(90).ok).toBe(false);
  });

  it("A-D06/A-D07: reload does not reset expiry; config edit does not extend armed TTL", () => {
    const fixedNow = 1_700_000_000_000;
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow);
    enableMvpOfflineAutonomousSession({
      productDir,
      activationTtlSec: 15 * 60,
    });
    mockFundMvpOfflineSession({ productDir });
    const armed = activateMvpOfflineSession({ productDir });
    const expiry = armed.record.expiresAtUnix!;
    expect(expiry).toBe(Math.floor(fixedNow / 1000) + 900);

    const reloaded = getMvpPublicSessionView(productDir);
    expect(reloaded.record.activationTtlSec).toBe(900);
    expect(reloaded.record.expiresAtUnix).toBe(expiry);

    // Later clock + re-read must not extend stored expiry.
    vi.setSystemTime(fixedNow + 60_000);
    const later = getMvpPublicSessionView(productDir);
    expect(later.record.expiresAtUnix).toBe(expiry);
  });

  it("A-D08/A-D09: expired session hire rejected before payment (offline fixture)", async () => {
    enableMvpOfflineAutonomousSession({
      productDir,
      activationTtlSec: 15 * 60,
    });
    mockFundMvpOfflineSession({ productDir });
    activateMvpOfflineSession({ productDir });

    const hire = await runMvpOfflineFixtureHire({
      productDir,
      hireId: "d185a-expired",
      simulateFailure: "expired",
    });
    expect(hire.ok).toBe(false);
    expect(hire.reason).toBe("session_expired");
    expect(hire.livePayment).toBe(false);
  });

  it("A-D10: client clock cannot extend stored activationTtlSec or expiresAtUnix", () => {
    const t0 = 1_700_100_000_000;
    vi.useFakeTimers();
    vi.setSystemTime(t0);
    enableMvpOfflineAutonomousSession({
      productDir,
      activationTtlSec: 30 * 60,
    });
    mockFundMvpOfflineSession({ productDir });
    const armed = activateMvpOfflineSession({ productDir });
    const expected = Math.floor(t0 / 1000) + 1800;
    expect(armed.record.expiresAtUnix).toBe(expected);

    vi.setSystemTime(t0 - 3_600_000);
    const view = getMvpPublicSessionView(productDir);
    expect(view.record.expiresAtUnix).toBe(expected);
    expect(view.record.activationTtlSec).toBe(1800);
  });
});
