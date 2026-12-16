import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activateMvpOfflineSession,
  confirmMvpOnChainFunding,
  disableMvpOfflineSession,
  enableMvpLiveAutonomousSession,
  getMvpPublicSessionView,
} from "./eip3009-mvp-offline-session.js";
import { writeEip3009SessionProduct } from "./eip3009-session-product-store.js";
import { setUsdcBalanceReaderForTests } from "./mvp-session-usdc-balance.js";
import {
  rearmMvpLiveFundedSession,
  resetMvpLiveHireInFlightForTests,
  runMvpLiveAutonomousHire,
} from "./mvp-live-autonomous-hire.js";
import {
  buildAuthorizedLiveHireEnvelope,
  fetchFreshLiveHireQuote,
  reviewLiveHireEnvelope,
} from "./mvp-live-hire-quote.js";
import { G1_APPROVED_RECIPIENT } from "./eip3009-demo-session-constants.js";
import { readDurableLedger } from "./eip3009-session-durable-ledger.js";
import { runtimeLedgerDir } from "./eip3009-session-runtime-state.js";

async function startMockPaidSeller(input?: {
  readonly behavior?: "ok" | "error" | "timeout" | "no_settle" | "requote";
  readonly envelope?: ReturnType<typeof buildAuthorizedLiveHireEnvelope>;
}): Promise<{ url: string; close: () => Promise<void> }> {
  const envelope = input?.envelope ?? buildAuthorizedLiveHireEnvelope();
  const behavior = input?.behavior ?? "ok";
  const server = createServer(async (req, res) => {
    if (behavior === "timeout") {
      // hang until client abort — respond very late
      await new Promise((r) => setTimeout(r, 30_000));
    }
    const pay = req.headers["payment-signature"];
    if (!pay) {
      if (behavior === "requote") {
        const drifted = buildAuthorizedLiveHireEnvelope({ amountAtomic: "2000" });
        res.writeHead(402, { "content-type": "application/json" });
        res.end(`${JSON.stringify(drifted)}\n`);
        return;
      }
      res.writeHead(402, { "content-type": "application/json" });
      res.end(`${JSON.stringify(envelope)}\n`);
      return;
    }
    if (behavior === "error") {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(`${JSON.stringify({ error: "seller_error" })}\n`);
      return;
    }
    if (behavior === "no_settle") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(`${JSON.stringify({ ok: true, result: "0x1" })}\n`);
      return;
    }
    const tx =
      "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const settle = Buffer.from(
      JSON.stringify({
        success: true,
        transaction: tx,
        network: "eip155:84532",
      }),
    ).toString("base64");
    res.writeHead(200, {
      "content-type": "application/json",
      "PAYMENT-RESPONSE": settle,
    });
    res.end(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: "0x1234",
      })}\n`,
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (addr == null || typeof addr === "string") throw new Error("bind");
  return {
    url: `http://127.0.0.1:${addr.port}/`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe("mvp live hire quote", () => {
  it("accepts authorized envelope and rejects amount/payTo drift", () => {
    const ok = reviewLiveHireEnvelope(buildAuthorizedLiveHireEnvelope());
    expect(ok.ok).toBe(true);
    const withinCeiling = reviewLiveHireEnvelope(
      buildAuthorizedLiveHireEnvelope({ amountAtomic: "2000" }),
    );
    expect(withinCeiling.ok).toBe(true);
    const badAmt = reviewLiveHireEnvelope(
      buildAuthorizedLiveHireEnvelope({ amountAtomic: "10001" }),
    );
    expect(badAmt.ok).toBe(false);
    const badPay = reviewLiveHireEnvelope(
      buildAuthorizedLiveHireEnvelope({
        payTo: "0x1111111111111111111111111111111111111111",
      }),
    );
    expect(badPay.ok).toBe(false);
  });

  it("fetchFreshLiveHireQuote uses injected 402 body", async () => {
    const envelope = buildAuthorizedLiveHireEnvelope();
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify(envelope), { status: 402 });
    const q = await fetchFreshLiveHireQuote({ fetchImpl });
    expect(q.ok).toBe(true);
    if (q.ok) expect(q.amountAtomic).toBe("1000");
  });
});

describe("mvp live autonomous hire (mocked)", () => {
  const prevState = process.env.AGENTHIRE_EIP3009_STATE_DIR;
  const prevReal = process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
  const prevPaid = process.env.AGENTHIRE_MVP_PAID_X402;
  let root = "";
  let productDir = "";

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "mvp-live-hire-"));
    productDir = join(root, "product");
    process.env.AGENTHIRE_EIP3009_STATE_DIR = root;
    process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = "YES";
    delete process.env.AGENTHIRE_MVP_PAID_X402;
    setUsdcBalanceReaderForTests(null);
    resetMvpLiveHireInFlightForTests();
  });

  afterEach(() => {
    setUsdcBalanceReaderForTests(null);
    resetMvpLiveHireInFlightForTests();
    if (prevState == null) delete process.env.AGENTHIRE_EIP3009_STATE_DIR;
    else process.env.AGENTHIRE_EIP3009_STATE_DIR = prevState;
    if (prevReal == null) delete process.env.AGENTHIRE_MVP_REAL_SESSION_OPS;
    else process.env.AGENTHIRE_MVP_REAL_SESSION_OPS = prevReal;
    if (prevPaid == null) delete process.env.AGENTHIRE_MVP_PAID_X402;
    else process.env.AGENTHIRE_MVP_PAID_X402 = prevPaid;
    rmSync(root, { recursive: true, force: true });
  });

  async function armedLiveSession() {
    const live = enableMvpLiveAutonomousSession({
      productDir,
      budgetAtomic: 1000n,
    });
    setUsdcBalanceReaderForTests(async () => 1000n);
    await confirmMvpOnChainFunding({
      productDir,
      txHash:
        "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      expectedSessionAddress: live.record.sessionAddress!,
    });
    return activateMvpOfflineSession({ productDir });
  }

  it("blocks paid path without PAID_X402 GO", async () => {
    await armedLiveSession();
    const res = await runMvpLiveAutonomousHire({ productDir });
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/live_paid_x402_requires_separate_po_go/);
    expect(res.paidPostSubmitted).toBe(false);
  });

  it("success mocked live paid: settle + activity + completed session", async () => {
    await armedLiveSession();
    const seller = await startMockPaidSeller();
    try {
      const res = await runMvpLiveAutonomousHire({
        productDir,
        allowMockedLivePaid: true,
        mockedSellerUrl: seller.url,
        envelope: buildAuthorizedLiveHireEnvelope({ endpoint: seller.url }),
        methodLabel: "eth_blockNumber",
        verifySettlementOnChain: async () => ({ ok: true, details: { mock: true } }),
      });
      expect(res.ok).toBe(true);
      expect(res.mode).toBe("mocked_live_paid");
      expect(res.txHash).toMatch(/^0x/);
      expect(res.explorerUrl).toContain("sepolia.basescan.org/tx/");
      expect(res.sellerResult?.ok).toBe(true);
      expect(res.sellerResult?.resultHex).toBe("0x1234");
      expect(res.sellerResult?.resultDecoded).toBe("4660");
      expect(JSON.stringify(res)).not.toMatch(/"transaction"\s*:/);
      const view = getMvpPublicSessionView(productDir);
      expect(view.record.status).toBe("completed");
      expect(view.record.signerRuntimeStatus).toBe("disabled");
      expect(view.paymentActivity[0]?.offlineFixture).toBe(false);
      expect(view.paymentActivity[0]?.settlementStatus).toBe("settled");
      expect(view.paymentActivity[0]?.sellerResultHex).toBe("0x1234");
      expect(view.paymentActivity[0]?.sellerResultDecoded).toBe("4660");
      expect(view.paymentActivity[0]?.sellerResultLabel).toMatch(
        /Latest Base Sepolia block is 4660/,
      );
    } finally {
      await seller.close();
    }
  });

  it("keeps a 0.01 session active after a 0.001 hire with 0.009 left", async () => {
    const live = enableMvpLiveAutonomousSession({
      productDir,
      budgetAtomic: 10000n,
      activationTtlSec: 3600,
    });
    setUsdcBalanceReaderForTests(async () => 10000n);
    await confirmMvpOnChainFunding({
      productDir,
      txHash:
        "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      expectedSessionAddress: live.record.sessionAddress!,
    });
    const armed = activateMvpOfflineSession({ productDir });
    const expiresAt = armed.record.expiresAtUnix;
    const address = armed.record.sessionAddress!;
    const keyPath = join(root, "keys", `session-${address.toLowerCase()}.key`);
    const seller = await startMockPaidSeller();
    try {
      const first = await runMvpLiveAutonomousHire({
        productDir,
        allowMockedLivePaid: true,
        mockedSellerUrl: seller.url,
        envelope: buildAuthorizedLiveHireEnvelope({ endpoint: seller.url }),
        chargeAmountAtomic: 1000n,
        verifySettlementOnChain: async () => ({ ok: true, details: { mock: true } }),
      });
      expect(first.ok).toBe(true);
      expect(first.ledgerState).toBe("active");
      const after = getMvpPublicSessionView(productDir);
      expect(after.record.status).toBe("created");
      expect(after.record.signerRuntimeStatus).toBe("armed");
      expect(after.record.oneShotExecutionStatus).toBe("created");
      expect(after.mockBalanceAtomic).toBe("9000");
      expect(after.record.remainingSessionBalanceLabel).toBe("0.009 USDC left");
      expect(after.record.expiresAtUnix).toBe(expiresAt);
      expect(after.record.approvedFundingExposureAtomic).toBe("10000");
      expect(existsSync(keyPath)).toBe(true);
      expect(
        readDurableLedger(after.record.sessionId!, runtimeLedgerDir(root))?.state,
      ).toBe("active");

      const second = await runMvpLiveAutonomousHire({
        productDir,
        allowMockedLivePaid: true,
        mockedSellerUrl: seller.url,
        envelope: buildAuthorizedLiveHireEnvelope({ endpoint: seller.url }),
        chargeAmountAtomic: 1000n,
        verifySettlementOnChain: async () => ({ ok: true, details: { mock: true } }),
      });
      expect(second.ok).toBe(true);
      const mid = getMvpPublicSessionView(productDir);
      expect(mid.mockBalanceAtomic).toBe("8000");
      expect(mid.record.status).toBe("created");
      expect(mid.record.expiresAtUnix).toBe(expiresAt);
      expect(existsSync(keyPath)).toBe(true);

      const over = await runMvpLiveAutonomousHire({
        productDir,
        chargeAmountAtomic: 8001n,
      });
      expect(over.ok).toBe(false);
      expect(over.reason).toMatch(/insufficient_session_balance/);
      expect(getMvpPublicSessionView(productDir).record.expiresAtUnix).toBe(
        expiresAt,
      );
      expect(existsSync(keyPath)).toBe(true);

      const forcedExpiry = Math.floor(Date.now() / 1000) - 5;
      writeEip3009SessionProduct(
        { expiresAtUnix: forcedExpiry },
        productDir,
      );
      const expired = await runMvpLiveAutonomousHire({
        productDir,
        allowMockedLivePaid: true,
        mockedSellerUrl: seller.url,
        envelope: buildAuthorizedLiveHireEnvelope({ endpoint: seller.url }),
        chargeAmountAtomic: 1000n,
      });
      expect(expired.ok).toBe(false);
      expect(expired.reason).toBe("session_expired");
      const still = getMvpPublicSessionView(productDir);
      expect(still.record.expiresAtUnix).toBe(forcedExpiry);
      expect(still.mockBalanceAtomic).toBe("8000");
    } finally {
      await seller.close();
    }
  });

  it("persists seller result when settle body includes transaction field", async () => {
    await armedLiveSession();
    const seller = await startMockPaidSeller({ behavior: "ok" });
    try {
      const res = await runMvpLiveAutonomousHire({
        productDir,
        allowMockedLivePaid: true,
        mockedSellerUrl: seller.url,
        envelope: buildAuthorizedLiveHireEnvelope({ endpoint: seller.url }),
        methodLabel: "eth_blockNumber",
        verifySettlementOnChain: async () => ({ ok: true, details: { mock: true } }),
      });
      expect(res.ok).toBe(true);
      // Public payload must remain scannable (transaction renamed out of nested evidence).
      const { scanMvpActionSecrets } = await import(
        "../../ui/mvp-action-secret-scan.js"
      );
      expect(() =>
        scanMvpActionSecrets({ ok: true, actionName: "actionMvpLiveHire", data: res }),
      ).not.toThrow();
      expect(res.sellerResult?.displayLabel).toContain("4660");
      expect(getMvpPublicSessionView(productDir).paymentActivity[0]?.sellerResultDecoded).toBe(
        "4660",
      );
    } finally {
      await seller.close();
    }
  });

  it("rejects mismatched quote amount before sign", async () => {
    await armedLiveSession();
    const res = await runMvpLiveAutonomousHire({
      productDir,
      allowMockedLivePaid: true,
      mockedSellerUrl: "http://127.0.0.1:9/",
      envelope: buildAuthorizedLiveHireEnvelope({ amountAtomic: "2000" }),
    });
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/quote_refused|quote_amount/);
    expect(res.paidPostSubmitted).toBe(false);
  });

  it("402 re-quote amount change is refused (no retry)", async () => {
    await armedLiveSession();
    const seller = await startMockPaidSeller({ behavior: "requote" });
    try {
      const res = await runMvpLiveAutonomousHire({
        productDir,
        allowMockedLivePaid: true,
        mockedSellerUrl: seller.url,
        serviceEndpoint: seller.url,
        // Force a live fetch of the seller 402 (no injected pin)
        fetchImpl: undefined,
        envelope: undefined,
      });
      expect(res.ok).toBe(false);
      expect(res.reason).toMatch(/quote_refused|quote_amount/);
      expect(res.paidPostSubmitted).toBe(false);
    } finally {
      await seller.close();
    }
  });

  it("insufficient on-chain balance refused before sign", async () => {
    await armedLiveSession();
    const res = await runMvpLiveAutonomousHire({
      productDir,
      allowMockedLivePaid: true,
      mockedSellerUrl: "http://127.0.0.1:9/",
      envelope: buildAuthorizedLiveHireEnvelope(),
      balanceAtomic: 0n,
    });
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/insufficient_on_chain_balance/);
    expect(res.paidPostSubmitted).toBe(false);
  });

  it("duplicate execute in-flight is refused", async () => {
    await armedLiveSession();
    const seller = await startMockPaidSeller({ behavior: "ok" });
    try {
      const envelope = buildAuthorizedLiveHireEnvelope({ endpoint: seller.url });
      const p1 = runMvpLiveAutonomousHire({
        productDir,
        allowMockedLivePaid: true,
        mockedSellerUrl: seller.url,
        envelope,
        verifySettlementOnChain: async () => ({ ok: true, details: {} }),
      });
      // Force in-flight by awaiting microtask then second call while first runs
      await Promise.resolve();
      const p2 = runMvpLiveAutonomousHire({
        productDir,
        allowMockedLivePaid: true,
        mockedSellerUrl: seller.url,
        envelope,
        verifySettlementOnChain: async () => ({ ok: true, details: {} }),
      });
      const [a, b] = await Promise.all([p1, p2]);
      const reasons = [a, b].map((r) => r.reason ?? (r.ok ? "ok" : "?"));
      expect(reasons.some((r) => /duplicate_execute_in_flight/.test(r))).toBe(
        true,
      );
    } finally {
      await seller.close();
    }
  });

  it("seller error marks uncertain and does not retry", async () => {
    await armedLiveSession();
    const seller = await startMockPaidSeller({ behavior: "error" });
    try {
      const res = await runMvpLiveAutonomousHire({
        productDir,
        allowMockedLivePaid: true,
        mockedSellerUrl: seller.url,
        envelope: buildAuthorizedLiveHireEnvelope({ endpoint: seller.url }),
        verifySettlementOnChain: async () => ({ ok: true, details: {} }),
      });
      expect(res.ok).toBe(false);
      expect(res.reason).toMatch(/live_http_500|uncertain/);
      expect(getMvpPublicSessionView(productDir).record.signerRuntimeStatus).toBe(
        "disabled",
      );
    } finally {
      await seller.close();
    }
  });

  it("ambiguous settlement (no settle header) fail-closes without retry", async () => {
    await armedLiveSession();
    const seller = await startMockPaidSeller({ behavior: "no_settle" });
    try {
      const res = await runMvpLiveAutonomousHire({
        productDir,
        allowMockedLivePaid: true,
        mockedSellerUrl: seller.url,
        envelope: buildAuthorizedLiveHireEnvelope({ endpoint: seller.url }),
        verifySettlementOnChain: async () => ({ ok: true, details: {} }),
      });
      expect(res.ok).toBe(false);
      expect(res.reason).toMatch(/ambiguous_settlement/);
    } finally {
      await seller.close();
    }
  });

  it("expired / disabled / insufficient balance refusals", async () => {
    const armed = await armedLiveSession();
    // expired
    const { writeEip3009SessionProduct } = await import(
      "./eip3009-session-product-store.js"
    );
    writeEip3009SessionProduct(
      { expiresAtUnix: Math.floor(Date.now() / 1000) - 5 },
      productDir,
    );
    expect(
      (await runMvpLiveAutonomousHire({ productDir, allowMockedLivePaid: true, mockedSellerUrl: "http://127.0.0.1:9/", envelope: buildAuthorizedLiveHireEnvelope() })).reason,
    ).toMatch(/session_expired/);

    // restore expiry then disable
    writeEip3009SessionProduct(
      { expiresAtUnix: Math.floor(Date.now() / 1000) + 1800, signerRuntimeStatus: "armed" },
      productDir,
    );
    disableMvpOfflineSession({ productDir, reason: "operator_disable" });
    expect(
      (await runMvpLiveAutonomousHire({ productDir, allowMockedLivePaid: true, mockedSellerUrl: "http://127.0.0.1:9/", envelope: buildAuthorizedLiveHireEnvelope() })).reason,
    ).toMatch(/session_not_armed|key_missing/);

    // re-arm path: key deleted by disable → refuse with stranded message
    const rearm = await rearmMvpLiveFundedSession({
      productDir,
      balanceAtomic: 1000n,
    });
    expect(rearm.ok).toBe(false);
    expect(rearm.reason).toMatch(/session_key_missing/);
    expect(armed.record.sessionAddress).toBeTruthy();
  });

  it("re-arm succeeds when key still present after soft disable of unused ledger", async () => {
    await armedLiveSession();
    // Soft-disable ledger only (keep key): mimic product disabled without key wipe
    const view = getMvpPublicSessionView(productDir);
    const { writeEip3009SessionProduct } = await import(
      "./eip3009-session-product-store.js"
    );
    const { disableDurableLedger } = await import(
      "./eip3009-session-durable-ledger.js"
    );
    disableDurableLedger(view.record.sessionId!, runtimeLedgerDir(root));
    writeEip3009SessionProduct(
      {
        signerRuntimeStatus: "disabled",
        status: "disabled",
        settlementResult: "Disabled: operator_soft_disable_keep_key",
      },
      productDir,
    );
    expect(
      existsSync(
        join(
          root,
          "keys",
          `session-${view.record.sessionAddress!.toLowerCase()}.key`,
        ),
      ),
    ).toBe(true);
    const rearm = await rearmMvpLiveFundedSession({
      productDir,
      balanceAtomic: 1000n,
    });
    expect(rearm.ok).toBe(true);
    expect(getMvpPublicSessionView(productDir).record.signerRuntimeStatus).toBe(
      "armed",
    );
    expect(
      readDurableLedger(view.record.sessionId!, runtimeLedgerDir(root))?.state,
    ).toBe("active");
  });
});
