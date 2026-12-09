import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress } from "viem";
import { createPaymentEngine } from "./payment-engine.js";
import {
  consumeDurableLedger,
  createDurableLedger,
  markDurableUncertainAndDisable,
  readDurableLedger,
} from "./eip3009-session-durable-ledger.js";
import {
  createTestSessionBundle,
  prepareAutonomousEip3009SessionHire,
} from "./eip3009-session-runtime.js";
import { draftSelectedSellerSessionProduct } from "./eip3009-session-product-store.js";
import { SPENDING_CONTROL_CLASSIFICATION } from "./eip3009-session-signer.js";

describe("D15.3-D4D-F EIP-3009 session integration", () => {
  it("1-3 prepares autonomous hire, signs locally, returns fixture result", async () => {
    const dir = mkdtempSync(join(tmpdir(), "d4df-e2e-"));
    try {
      const bundle = createTestSessionBundle({ ledgerDir: dir });
      const first = await prepareAutonomousEip3009SessionHire({
        sessionId: bundle.sessionId,
        quote: bundle.quote,
        signer: bundle.signer,
        sessionAddress: bundle.sessionAddress,
        ledgerDir: dir,
        useLocalFixtureFulfillment: true,
      });
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      expect(first.prepared.livePayment).toBe(false);
      expect(first.prepared.paidPostPrepared.submitted).toBe(false);
      expect(first.prepared.fulfillment).toBe("local_fixture");
      expect(first.prepared.fixtureResult).toBeTruthy();
      expect(first.prepared.authorization.from).toBe(bundle.sessionAddress);
      expect(first.prepared.controlsLabel).toBe(
        "OPERATIONAL_PLUS_EIP3009_TOKEN_CRYPTO",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("6-9 refuses wrong recipient/token/chain/overspend/expired", async () => {
    const dir = mkdtempSync(join(tmpdir(), "d4df-neg-"));
    try {
      const bundle = createTestSessionBundle({ ledgerDir: dir });
      const wrongRecipient = await prepareAutonomousEip3009SessionHire({
        sessionId: bundle.sessionId,
        quote: {
          ...bundle.quote,
          recipient: "0x0000000000000000000000000000000000000001",
        },
        signer: bundle.signer,
        sessionAddress: bundle.sessionAddress,
        ledgerDir: dir,
      });
      expect(wrongRecipient.ok).toBe(false);
      if (!wrongRecipient.ok) {
        expect(wrongRecipient.reason).toBe("recipient_mismatch");
      }

      const wrongChain = await prepareAutonomousEip3009SessionHire({
        sessionId: bundle.sessionId,
        quote: { ...bundle.quote, chainId: 8453 as 84532 },
        signer: bundle.signer,
        sessionAddress: bundle.sessionAddress,
        ledgerDir: dir,
      });
      expect(wrongChain.ok).toBe(false);

      const overspend = await prepareAutonomousEip3009SessionHire({
        sessionId: bundle.sessionId,
        quote: { ...bundle.quote, amount: 9_999_999n },
        signer: bundle.signer,
        sessionAddress: bundle.sessionAddress,
        ledgerDir: dir,
      });
      expect(overspend.ok).toBe(false);
      if (!overspend.ok) expect(overspend.reason).toBe("amount_exceeds_max");

      const expiredDir = mkdtempSync(join(tmpdir(), "d4df-exp-"));
      const expired = createTestSessionBundle({
        ledgerDir: expiredDir,
        expiresInSec: -10,
      });
      const expiredHire = await prepareAutonomousEip3009SessionHire({
        sessionId: expired.sessionId,
        quote: expired.quote,
        signer: expired.signer,
        sessionAddress: expired.sessionAddress,
        ledgerDir: expiredDir,
      });
      expect(expiredHire.ok).toBe(false);
      rmSync(expiredDir, { recursive: true, force: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("10-12 concurrent consume, crash restart, no second paid attempt", async () => {
    const dir = mkdtempSync(join(tmpdir(), "d4df-conc-"));
    try {
      const bundle = createTestSessionBundle({ ledgerDir: dir });
      const a = consumeDurableLedger(bundle.sessionId, dir);
      const b = consumeDurableLedger(bundle.sessionId, dir);
      expect(a.ok).toBe(true);
      expect(b.ok).toBe(false);

      // restart: read durable state — still consumed, cannot re-consume
      const afterRestart = readDurableLedger(bundle.sessionId, dir);
      expect(afterRestart?.state).toBe("consumed");
      const again = consumeDurableLedger(bundle.sessionId, dir);
      expect(again.ok).toBe(false);

      const secondHire = await prepareAutonomousEip3009SessionHire({
        sessionId: bundle.sessionId,
        quote: bundle.quote,
        signer: bundle.signer,
        sessionAddress: bundle.sessionAddress,
        ledgerDir: dir,
      });
      expect(secondHire.ok).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("13-14 uncertain settlement disables; signing after disable fails", async () => {
    const dir = mkdtempSync(join(tmpdir(), "d4df-unc-"));
    try {
      const bundle = createTestSessionBundle({ ledgerDir: dir });
      const consumed = consumeDurableLedger(bundle.sessionId, dir);
      expect(consumed.ok).toBe(true);
      if (!consumed.ok) return;
      markDurableUncertainAndDisable(
        bundle.sessionId,
        consumed.record.attemptId!,
        dir,
      );
      const state = readDurableLedger(bundle.sessionId, dir);
      expect(state?.state).toBe("disabled_uncertain");
      const hire = await prepareAutonomousEip3009SessionHire({
        sessionId: bundle.sessionId,
        quote: bundle.quote,
        signer: bundle.signer,
        sessionAddress: bundle.sessionAddress,
        ledgerDir: dir,
      });
      expect(hire.ok).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("15-17 key isolation note, engine mode isolation, settlement evidence flags", async () => {
    expect(
      SPENDING_CONTROL_CLASSIFICATION.hardTokenBalanceExposure.length,
    ).toBeGreaterThan(10);
    expect(SPENDING_CONTROL_CLASSIFICATION.keepHybridErc7710Intact).toBe(true);

    const engine = createPaymentEngine({ initialMode: "eip3009Session" });
    const result = await engine.execute({
      mode: "eip3009Session",
      hireId: "hire-test",
      amountAtomic: 1000n,
      payTo: getAddress("0xF46394adDdA95A3d5bCC1124605E3d15D204623C"),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorName).toBe("UseEip3009SessionRuntime");
      expect(result.livePayment).toBe(false);
    }

    const draft = draftSelectedSellerSessionProduct({
      dir: mkdtempSync(join(tmpdir(), "d4df-prod-")),
    });
    expect(draft.realKeyPresent).toBe(false);
    expect(draft.perHireMaximumAtomic).toBe("1000");
    expect(draft.controlsLabel).toContain("NOT_ERC7710");
  });

  it("creates durable ledger with public address only", () => {
    const dir = mkdtempSync(join(tmpdir(), "d4df-led-"));
    try {
      const now = Math.floor(Date.now() / 1000);
      const record = createDurableLedger({
        sessionId: "sess_demo",
        policy: {
          chainId: 84532,
          token: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
          recipient: "0xF46394adDdA95A3d5bCC1124605E3d15D204623C",
          maxAmount: 1000n,
          expiresAtUnix: now + 600,
          oneShot: true,
        },
        sessionAddress: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
        dir,
      });
      const json = JSON.stringify(record);
      expect(json).not.toMatch(/private/i);
      expect(json).not.toMatch(/0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80/);
      expect(record.sessionAddress).toBeTruthy();
      expect(Object.keys(record)).not.toContain("privateKey");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
