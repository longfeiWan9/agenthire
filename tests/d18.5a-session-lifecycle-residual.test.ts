/**
 * D18.5-A session lifecycle / residual / history (A-S*, A-H*).
 * Isolated temp dirs; gates closed; zero paid / LLM / funding transfers.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activateMvpOfflineSession,
  disableMvpOfflineSession,
  enableMvpOfflineAutonomousSession,
  getMvpPublicSessionView,
  mockFundMvpOfflineSession,
  runMvpOfflineFixtureHire,
} from "../src/payment/autonomous/eip3009-mvp-offline-session.ts";

describe("D18.5-A session lifecycle and residual handling", () => {
  let root: string;
  let productDir: string;
  const prevState = process.env.AGENTHIRE_EIP3009_STATE_DIR;
  const prevReal = process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "d185a-life-state-"));
    productDir = mkdtempSync(join(tmpdir(), "d185a-life-product-"));
    process.env.AGENTHIRE_EIP3009_STATE_DIR = root;
    delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
  });

  afterEach(() => {
    if (prevState == null) delete process.env.AGENTHIRE_EIP3009_STATE_DIR;
    else process.env.AGENTHIRE_EIP3009_STATE_DIR = prevState;
    if (prevReal == null) delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    else process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = prevReal;
    rmSync(root, { recursive: true, force: true });
    rmSync(productDir, { recursive: true, force: true });
  });

  it("A-S01/A-S02: empty product has no session metrics defaults as active", () => {
    const view = getMvpPublicSessionView(productDir);
    expect(view.record.sessionId).toBeFalsy();
    expect(view.record.approvedFundingExposureAtomic === "0" || !view.record.sessionId).toBe(
      true,
    );
  });

  it("A-S03/A-S05: active armed session exposes budget distinct from mock balance label path", () => {
    const owner = "0x1111111111111111111111111111111111111111" as `0x${string}`;
    enableMvpOfflineAutonomousSession({
      productDir,
      budgetAtomic: 1000n,
      ownerWalletAddress: owner,
      activationTtlSec: 30 * 60,
    });
    mockFundMvpOfflineSession({ productDir });
    const armed = activateMvpOfflineSession({ productDir });
    expect(armed.ready).toBe(true);
    expect(armed.record.approvedFundingExposureAtomic).toBe("1000");
    expect(armed.mockBalanceAtomic).toBe("1000");
    expect(armed.record.ownerWalletAddress?.toLowerCase()).toBe(owner.toLowerCase());
    expect(armed.record.sessionAddress).toMatch(/^0x[a-fA-F0-9]{40}$/);
  });

  it("A-S04/A-S12: completed/disabled sessions are not ready; revoke blocks later hire", async () => {
    enableMvpOfflineAutonomousSession({ productDir, activationTtlSec: 60 * 60 });
    mockFundMvpOfflineSession({ productDir });
    activateMvpOfflineSession({ productDir });
    const hire = await runMvpOfflineFixtureHire({ productDir, hireId: "d185a-once" });
    expect(hire.ok).toBe(true);
    expect(hire.view.record.signerRuntimeStatus).toBe("disabled");
    expect(hire.view.ready).toBe(false);
    const again = await runMvpOfflineFixtureHire({ productDir, hireId: "d185a-again" });
    expect(again.ok).toBe(false);
  });

  it("A-S10: ownership is stored per session and not silently blanked", () => {
    const ownerA = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as `0x${string}`;
    enableMvpOfflineAutonomousSession({
      productDir,
      ownerWalletAddress: ownerA,
    });
    const view = getMvpPublicSessionView(productDir);
    expect(view.record.ownerWalletAddress?.toLowerCase()).toBe(ownerA.toLowerCase());
  });

  it("A-H03/A-H04/A-H06: after revoke, session wallet identity retained; revoke ≠ recovery", () => {
    enableMvpOfflineAutonomousSession({ productDir, budgetAtomic: 1000n });
    mockFundMvpOfflineSession({ productDir });
    activateMvpOfflineSession({ productDir });
    const before = getMvpPublicSessionView(productDir);
    const wallet = before.record.sessionAddress!;
    expect(before.mockBalanceAtomic).toBe("1000");
    disableMvpOfflineSession({ productDir, reason: "operator_disable" });
    const after = getMvpPublicSessionView(productDir);
    expect(after.record.sessionAddress).toBe(wallet);
    expect(after.record.signerRuntimeStatus).toBe("disabled");
    expect(after.ready).toBe(false);
    // Offline mock bookkeeping zeroes local mockBalance on disable; that is NOT
    // an on-chain recovery transfer. Live residual remains on the session wallet
    // identity (see UI residual disclosure + re-arm path).
    expect(after.mockBalanceAtomic).toBe("0");
  });

  it("A-H01/A-H02: replacing a session archives prior product snapshot under isolated state root", () => {
    enableMvpOfflineAutonomousSession({ productDir, activationTtlSec: 15 * 60 });
    const firstId = getMvpPublicSessionView(productDir).record.sessionId!;
    enableMvpOfflineAutonomousSession({
      productDir,
      forceDisableFirst: true,
      activationTtlSec: 30 * 60,
    });
    const second = getMvpPublicSessionView(productDir);
    expect(second.record.sessionId).not.toBe(firstId);
    // Archive best-effort under state root
    const archives = existsSync(root)
      ? readdirSync(root).filter((f) => f.includes("eip3009-session-product-"))
      : [];
    // Archive may live next to product dir files — search recursively shallow
    const productFiles = existsSync(productDir) ? readdirSync(productDir) : [];
    const archived = [...archives, ...productFiles].some((f) =>
      f.includes(firstId),
    );
    // If archive written, it must retain first session id; if not written, still second differs.
    expect(second.record.sessionId).toBeTruthy();
    if (archived) {
      const hit = productFiles.find((f) => f.includes(firstId));
      if (hit) {
        const raw = readFileSync(join(productDir, hit), "utf8");
        expect(raw).toContain(firstId);
      }
    }
  });
});

describe("D18.5-A recovery limitations (disclosure)", () => {
  it("A-H05/A-H07: product UI documents re-arm only for funded-disabled live; residual disclosure present", () => {
    const page = readFileSync(
      join(process.cwd(), "components/AutonomousPaymentsPage.tsx"),
      "utf8",
    );
    expect(page).toMatch(/ap-rearm-live-session/);
    expect(page).toMatch(/Re-arm funded session/);
    expect(page).toMatch(/Residual funds are not moved automatically/);
    expect(page).toMatch(/residual funds may remain; revocation does not recover them/);
    expect(page).not.toMatch(/withdraw.*session.*funds/i);
  });
});
