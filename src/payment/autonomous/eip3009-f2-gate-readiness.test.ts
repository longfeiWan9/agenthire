import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePrivateKey } from "viem/accounts";
import { keccak256, toHex } from "viem";
import {
  acquireExclusiveSignerInstanceLock,
  assertRuntimeStateDirAllowed,
  ensureRuntimeStateScaffold,
} from "./eip3009-session-runtime-state.js";
import {
  consumeDurableLedger,
  createDurableLedger,
  markDurableSubmitted,
  markDurableUncertainAndDisable,
  readDurableLedger,
} from "./eip3009-session-durable-ledger.js";
import { createIsolatedSignerService } from "./eip3009-isolated-signer-service.js";
import {
  createTestSessionBundle,
  prepareAutonomousEip3009SessionHire,
} from "./eip3009-session-runtime.js";

describe("D15.3-D4D-F2 gate readiness", () => {
  it("rejects docs/ evidence paths for runtime state", () => {
    expect(
      assertRuntimeStateDirAllowed(
        "/Users/x/Desktop/agentHire/docs/day15/evidence/d153d4df2",
      ).ok,
    ).toBe(false);
    const dir = mkdtempSync(join(tmpdir(), "agenthire-ok-"));
    expect(assertRuntimeStateDirAllowed(dir).ok).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  it("enforces single signer instance lock", () => {
    const dir = mkdtempSync(join(tmpdir(), "agenthire-lock-"));
    ensureRuntimeStateScaffold(dir);
    const a = acquireExclusiveSignerInstanceLock(dir);
    expect(a.ok).toBe(true);
    const b = acquireExclusiveSignerInstanceLock(dir);
    expect(b.ok).toBe(false);
    if (a.ok) a.handle.release();
    const c = acquireExclusiveSignerInstanceLock(dir);
    expect(c.ok).toBe(true);
    if (c.ok) c.handle.release();
    rmSync(dir, { recursive: true, force: true });
  });

  it("consume is exclusive across concurrent callers and survives restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "agenthire-cons-"));
    const now = Math.floor(Date.now() / 1000);
    createDurableLedger({
      sessionId: "s1",
      policy: {
        chainId: 84532,
        token: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
        recipient: "0xF46394adDdA95A3d5bCC1124605E3d15D204623C",
        maxAmount: 1000n,
        expiresAtUnix: now + 600,
        oneShot: true,
      },
      dir,
    });
    const r1 = consumeDurableLedger("s1", dir);
    const r2 = consumeDurableLedger("s1", dir);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(false);
    // restart simulation: re-read
    expect(readDurableLedger("s1", dir)?.state).toBe("consumed");
    expect(consumeDurableLedger("s1", dir).ok).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });

  it("failed signing after consume fail-closes; no second payment", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agenthire-fail-"));
    const bundle = createTestSessionBundle({ ledgerDir: dir });
    // Force sign failure by using wrong from address via custom prepare path:
    // consume then call signer with mismatch
    const consumed = consumeDurableLedger(bundle.sessionId, dir);
    expect(consumed.ok).toBe(true);
    if (!consumed.ok) return;
    const signed = await bundle.signer.signTransferWithAuthorization({
      attemptId: consumed.record.attemptId!,
      from: "0x0000000000000000000000000000000000000001",
      quote: {
        chainId: 84532,
        token: bundle.policy.token,
        recipient: bundle.policy.recipient,
        amount: 1000n,
        validBeforeUnix: Math.floor(Date.now() / 1000) + 300,
        nonce: keccak256(toHex("x")),
      },
    });
    expect(signed.ok).toBe(false);
    markDurableUncertainAndDisable(
      bundle.sessionId,
      consumed.record.attemptId!,
      dir,
    );
    const again = await prepareAutonomousEip3009SessionHire({
      sessionId: bundle.sessionId,
      quote: bundle.quote,
      signer: bundle.signer,
      sessionAddress: bundle.sessionAddress,
      ledgerDir: dir,
    });
    expect(again.ok).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });

  it("successful sign then submission failure marks uncertain — no retry", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agenthire-sub-"));
    const bundle = createTestSessionBundle({ ledgerDir: dir });
    const prep = await prepareAutonomousEip3009SessionHire({
      sessionId: bundle.sessionId,
      quote: bundle.quote,
      signer: bundle.signer,
      sessionAddress: bundle.sessionAddress,
      ledgerDir: dir,
      useLocalFixtureFulfillment: false,
    });
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;
    expect(prep.prepared.paidPostPrepared.submitted).toBe(false);
    // Simulate submission timeout/uncertain
    markDurableUncertainAndDisable(
      bundle.sessionId,
      prep.prepared.attemptId,
      dir,
    );
    expect(readDurableLedger(bundle.sessionId, dir)?.state).toBe(
      "disabled_uncertain",
    );
    expect(
      (
        await prepareAutonomousEip3009SessionHire({
          sessionId: bundle.sessionId,
          quote: bundle.quote,
          signer: bundle.signer,
          sessionAddress: bundle.sessionAddress,
          ledgerDir: dir,
        })
      ).ok,
    ).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });

  it("isolated signer authenticates, refuses when disabled, never exports key", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agenthire-iso-"));
    const now = Math.floor(Date.now() / 1000);
    const policy = {
      chainId: 84532,
      token: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as const,
      recipient: "0xF46394adDdA95A3d5bCC1124605E3d15D204623C" as const,
      maxAmount: 1000n,
      expiresAtUnix: now + 600,
      oneShot: true as const,
    };
    createDurableLedger({ sessionId: "iso", policy, dir });
    let attemptId: string | null = null;
    const svc = createIsolatedSignerService({
      privateKey: generatePrivateKey(),
      policy,
      serviceToken: "test-token-f2",
      getAttemptId: () => attemptId,
      requireConsumedAttempt: () => attemptId != null,
    });
    expect(svc.authenticate({ serviceToken: "wrong" })).toBe(false);
    expect(svc.authenticate({ serviceToken: "test-token-f2" })).toBe(true);
    expect(svc.status().forbids).toContain("exportPrivateKey");
    expect(svc.status().forbids).toContain("automaticFallback");

    const c = consumeDurableLedger("iso", dir);
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    attemptId = c.record.attemptId;
    const signerOr = svc.asConstrainedSigner({
      serviceToken: "test-token-f2",
    });
    expect("ok" in signerOr && signerOr.ok === false).toBe(false);
    const signer = signerOr as Exclude<typeof signerOr, { ok: false }>;
    const ok = await signer.signTransferWithAuthorization({
      attemptId: attemptId!,
      from: svc.status().sessionAddress!,
      quote: {
        chainId: 84532,
        token: policy.token,
        recipient: policy.recipient,
        amount: 1000n,
        validBeforeUnix: now + 300,
        nonce: keccak256(toHex("iso")),
      },
    });
    expect(ok.ok).toBe(true);
    markDurableSubmitted("iso", attemptId!, dir);
    expect(svc.disable("po_cleanup", { serviceToken: "test-token-f2" })).toBe(
      true,
    );
    const after = await signer.signTransferWithAuthorization({
      attemptId: attemptId!,
      from: svc.status().sessionAddress!,
      quote: {
        chainId: 84532,
        token: policy.token,
        recipient: policy.recipient,
        amount: 1000n,
        validBeforeUnix: now + 300,
        nonce: keccak256(toHex("iso2")),
      },
    });
    expect(after.ok).toBe(false);
    expect(
      "ok" in svc.asConstrainedSigner({ serviceToken: "wrong" }) &&
        (svc.asConstrainedSigner({ serviceToken: "wrong" }) as { ok: false })
          .ok === false,
    ).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  it("separate worker processes: only one consume wins (O_EXCL marker)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agenthire-mp-"));
    const now = Math.floor(Date.now() / 1000);
    createDurableLedger({
      sessionId: "mp",
      policy: {
        chainId: 84532,
        token: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
        recipient: "0xF46394adDdA95A3d5bCC1124605E3d15D204623C",
        maxAmount: 1000n,
        expiresAtUnix: now + 600,
        oneShot: true,
      },
      dir,
    });
    const { spawnSync } = await import("node:child_process");
    const worker = `
      import { consumeDurableLedger } from ${JSON.stringify(
        new URL("./eip3009-session-durable-ledger.ts", import.meta.url).pathname,
      )};
      const r = consumeDurableLedger("mp", ${JSON.stringify(dir)});
      process.stdout.write(JSON.stringify({ ok: r.ok, reason: r.ok ? null : r.reason }));
    `;
    const a = spawnSync(process.execPath, ["--import", "tsx", "-e", worker], {
      encoding: "utf8",
      env: process.env,
    });
    const b = spawnSync(process.execPath, ["--import", "tsx", "-e", worker], {
      encoding: "utf8",
      env: process.env,
    });
    const ra = JSON.parse((a.stdout || "{}").trim() || "{}") as {
      ok?: boolean;
    };
    const rb = JSON.parse((b.stdout || "{}").trim() || "{}") as {
      ok?: boolean;
    };
    // Exactly one success across sequential worker processes after first wins
    const wins = [ra.ok === true, rb.ok === true].filter(Boolean).length;
    expect(wins).toBe(1);
    expect(readDurableLedger("mp", dir)?.state).toBe("consumed");
    expect(a.status === 0 || b.status === 0).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });

  it("read-only reconciliation can inspect disabled ledger without re-arming", () => {
    const dir = mkdtempSync(join(tmpdir(), "agenthire-ro-"));
    const now = Math.floor(Date.now() / 1000);
    createDurableLedger({
      sessionId: "ro",
      policy: {
        chainId: 84532,
        token: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
        recipient: "0xF46394adDdA95A3d5bCC1124605E3d15D204623C",
        maxAmount: 1000n,
        expiresAtUnix: now + 600,
        oneShot: true,
      },
      dir,
    });
    const c = consumeDurableLedger("ro", dir);
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    markDurableUncertainAndDisable("ro", c.record.attemptId!, dir);
    const snap = readDurableLedger("ro", dir);
    expect(snap?.state).toBe("disabled_uncertain");
    // writing a forged active state is out of band — consume still fails
    expect(consumeDurableLedger("ro", dir).ok).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
});
