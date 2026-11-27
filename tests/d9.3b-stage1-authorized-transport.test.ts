/**
 * D9.3-B Stage 1 — authorized live transport branch exists (gate still closed in ops).
 * Offline mock fetch only when test opens a synthetic gate.
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createControlledPaidTransport,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  openAttemptLedger,
  type LiveExecutionGate,
} from "../src/payment/execution-prep/index.ts";

describe("D9.3-B Stage 1 authorized submitLivePaid branch", () => {
  it("performs single mock fetch when gate open; refuses when closed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "d93b-live-"));
    const path = join(dir, "ledger.json");
    const ledger = openAttemptLedger(path);
    const record = ledger.reserve({
      attemptId: "live-1",
      approvalFingerprint: "d93b-stage1-approval-fp",
      providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
      method: "GET",
      endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
      network: "eip155:84532",
      asset: JAMBO_SEPOLIA_SMOKE_SCOPE.asset,
      amountAtomic: "1000",
      payTo: JAMBO_SEPOLIA_SMOKE_SCOPE.payTo,
    });
    const binding = {
      method: "GET" as const,
      url: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
      body: null,
      timeoutMs: 1000,
      attemptId: "live-1",
      authorizationFingerprint: "d93b",
      paymentHeaderName: "PAYMENT-SIGNATURE" as const,
    };

    const closed = createControlledPaidTransport({ ledger, allowedBinding: binding });
    await expect(
      closed.submitLivePaid({
        record,
        binding,
        paymentSignatureHeader: "sig",
      }),
    ).rejects.toThrow(/GATE_CLOSED|gate is closed|NO_LIVE_PAYMENT/i);

    const openGate: LiveExecutionGate = {
      open: true,
      reason: "test-only synthetic gate",
      optionBActive: true,
      realSigningAuthorized: true,
      livePaymentAuthorized: true,
    };
    const armed = createControlledPaidTransport({
      ledger,
      allowedBinding: binding,
      gate: openGate,
    });
    expect(armed.livePaidEnabled).toBe(true);

    let fetched = 0;
    const result = await armed.submitLivePaid({
      record,
      binding,
      paymentSignatureHeader: "sig",
      fetchImpl: (async () => {
        fetched += 1;
        return new Response(JSON.stringify({ demo: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
    });
    expect(fetched).toBe(1);
    expect(result.networkIssued).toBe(true);
    expect(result.synthetic).toBe(false);
    expect(result.attemptId).toBe("live-1");
    expect(result.status).toBe(200);
  });
});
