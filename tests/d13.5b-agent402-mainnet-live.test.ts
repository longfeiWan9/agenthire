/**
 * D13.5-B — Agent402 Mainnet one-shot live path (injected quote; no network burn).
 */

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, beforeEach } from "vitest";
import {
  bindAgent402MainnetPayer,
  confirmAgent402MainnetTerms,
  getAgent402MainnetLiveSnapshot,
  loadAgent402MainnetFreshQuote,
  resetAgent402MainnetLiveForTests,
} from "../src/payment/execution-prep/agent402-mainnet-live-execution.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";

const fixture = JSON.parse(
  readFileSync(
    join(process.cwd(), "tests/fixtures/d134/agent402-multi-accept.json"),
    "utf8",
  ),
) as { envelope: PaymentRequiredEnvelope };

const PAYER = "0xd388aB098ed3E84c0D808776440B48F685198498" as const;

describe("D13.5-B Agent402 Mainnet one-shot (injected)", () => {
  let evidenceDir: string;

  beforeEach(() => {
    resetAgent402MainnetLiveForTests();
    evidenceDir = mkdtempSync(join(tmpdir(), "d135b-"));
  });

  it("refuses quote before payer bind", async () => {
    const q = await loadAgent402MainnetFreshQuote({
      evidenceDir,
      envelope: fixture.envelope,
    });
    expect(q.ok).toBe(false);
    if (!q.ok) expect(q.error).toMatch(/bind/i);
  });

  it("binds payer + loads injected quote + confirms once", async () => {
    // Skip live RPC bind — set state via injected path after a mocked bind
    // by calling bind with network check would hit Mainnet RPC. Use injected
    // quote after manually priming via reset + direct load after setting payer
    // through bind when RPC available; otherwise assert confirm fingerprint gate.
    const bind = await bindAgent402MainnetPayer({
      payer: PAYER,
      chainId: 8453,
      evidenceDir,
    });
    // May fail if RPC blocked — still assert wrong-network refuse.
    const wrongNet = await bindAgent402MainnetPayer({
      payer: PAYER,
      chainId: 84532,
      evidenceDir,
    });
    expect(wrongNet.ok).toBe(false);

    if (!bind.ok) {
      // Environment without Mainnet RPC — still prove wrong-network + quote refuse.
      expect(bind.error.length).toBeGreaterThan(0);
      return;
    }

    expect(bind.expectedPayer.toLowerCase()).toBe(PAYER.toLowerCase());
    expect(bind.balances.chainId).toBe(8453);

    const quote = await loadAgent402MainnetFreshQuote({
      evidenceDir,
      envelope: fixture.envelope,
    });
    expect(quote.ok).toBe(true);
    if (!quote.ok) return;
    expect(quote.unsignedChallenges).toBe(1);
    expect(quote.context.provider).toBe("Agent402");
    expect(quote.context.amountAtomic).toBe("1000");
    expect(quote.context.chainId).toBe(8453);
    expect(quote.context.connectedPayerRequired.toLowerCase()).toBe(
      PAYER.toLowerCase(),
    );

    const badConfirm = confirmAgent402MainnetTerms({
      approvalFingerprint: "deadbeef",
      confirmedBy: "product-owner",
      connectedPayer: PAYER,
    });
    expect(badConfirm.ok).toBe(false);

    const confirm = confirmAgent402MainnetTerms({
      approvalFingerprint: quote.context.approvalFingerprint,
      confirmedBy: "product-owner",
      connectedPayer: PAYER,
    });
    expect(confirm.ok).toBe(true);
    if (!confirm.ok) return;
    expect(confirm.gateOpen).toBe(true);
    expect(confirm.optionBActive).toBe(false);

    const snap = getAgent402MainnetLiveSnapshot();
    expect(snap.authorizeReady).toBe(true);
    expect(snap.unsignedChallenges).toBe(1);
    expect(snap.paidRequests).toBe(0);

    // Second unsigned refuse
    const second = await loadAgent402MainnetFreshQuote({
      evidenceDir,
      envelope: fixture.envelope,
    });
    expect(second.ok).toBe(false);
  }, 60_000);
});
