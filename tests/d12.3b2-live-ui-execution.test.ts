/**
 * D12.3-B2 — Live UI execution session (gate closed until PO confirm).
 * NO_REAL_WALLET_SIGNING / NO_PAID_REQUEST in these tests.
 *
 * D13.3 Task A: every test uses an isolated temp evidenceDir so preserved
 * real B2/R1 authorization state under docs/day12/evidence/d123b/ is never
 * read or mutated.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  confirmFreshLiveAuthorizationTerms,
  getLiveUiExecutionSnapshot,
  loadFinalFreshLiveQuote,
  prepareLiveBrowserUiSigning,
  resetLiveUiExecutionForTests,
  closeLiveUiExecutionPermission,
  APPROVED_LIVE_PAYER,
  APPROVED_LIVE_WIRE_ASSET,
  APPROVED_LIVE_WIRE_PAYTO,
} from "../src/payment/execution-prep/index.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";
import {
  actionConfirmFreshLiveAuthorizationTerms,
  actionPrepareLiveBrowserX402Signing,
} from "../src/ui/browser-x402-actions.ts";

const REAL_EVIDENCE_DIR = join(process.cwd(), "docs/day12/evidence/d123b");

const envelope = JSON.parse(
  readFileSync(
    join(
      process.cwd(),
      "docs/day9/evidence/d92a/d92a-jambo-unpaid-challenge.payment-required.decoded.json",
    ),
    "utf8",
  ),
) as PaymentRequiredEnvelope;

let testEvidenceDir: string;

beforeEach(() => {
  resetLiveUiExecutionForTests();
  testEvidenceDir = mkdtempSync(join(tmpdir(), "d123b2-live-ui-"));
});

afterEach(() => {
  resetLiveUiExecutionForTests();
  if (testEvidenceDir && existsSync(testEvidenceDir)) {
    rmSync(testEvidenceDir, { recursive: true, force: true });
  }
});

function loadInjectedQuote() {
  return loadFinalFreshLiveQuote({
    envelope,
    evidenceDir: testEvidenceDir,
    nowIso: new Date().toISOString(),
  });
}

describe("D12.3-B2 closed-gate and confirmation binding", () => {
  it("loads quote without opening gate or issuing signing data", async () => {
    const loaded = await loadInjectedQuote();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.gateOpen).toBe(false);
    expect(loaded.executableSigningIssued).toBe(false);
    expect(loaded.context.amountAtomic).toBe("1000");
    expect(loaded.context.wireAsset).toBe(APPROVED_LIVE_WIRE_ASSET);
    expect(loaded.context.wirePayTo).toBe(APPROVED_LIVE_WIRE_PAYTO);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    const snap = getLiveUiExecutionSnapshot();
    expect(snap.authorizeReady).toBe(false);
    expect(snap.optionBActive).toBe(false);
  });

  it("refuses live prep before PO confirmation", async () => {
    await loadInjectedQuote();
    const prep = await prepareLiveBrowserUiSigning({
      payer: APPROVED_LIVE_PAYER,
    });
    expect(prep.ok).toBe(false);
  });

  it("PO confirm opens scoped gate with Option B inactive", async () => {
    const loaded = await loadInjectedQuote();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const confirmed = confirmFreshLiveAuthorizationTerms({
      approvalFingerprint: loaded.context.approvalFingerprint,
      confirmedBy: "product-owner",
    });
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;
    expect(confirmed.gateOpen).toBe(true);
    expect(confirmed.optionBActive).toBe(false);
    expect(confirmed.experimentalActive).toBe(true);
    expect(confirmed.executableSigningIssued).toBe(false);
    const snap = getLiveUiExecutionSnapshot();
    expect(snap.authorizeReady).toBe(true);
    expect(snap.optionBActive).toBe(false);
    expect(snap.confirmed).toBe(true);
    closeLiveUiExecutionPermission("test cleanup");
    const closed = getLiveUiExecutionSnapshot();
    expect(closed.gateOpen).toBe(false);
    expect(closed.confirmed).toBe(false);
  });

  it("unpaid failed terminal does not keep confirmed=true", async () => {
    const loaded = await loadInjectedQuote();
    if (!loaded.ok) throw new Error("load failed");
    confirmFreshLiveAuthorizationTerms({
      approvalFingerprint: loaded.context.approvalFingerprint,
      confirmedBy: "product-owner",
    });
    closeLiveUiExecutionPermission("simulated INVALID_SIGNATURE before pay");
    // Mimic failClose unpaid terminal.
    const g = globalThis as typeof globalThis & {
      __d123b2LiveUi?: {
        current: { phase: string; paidRequests: number; result: unknown };
      };
    };
    if (g.__d123b2LiveUi) {
      g.__d123b2LiveUi.current.phase = "paid_terminal";
      g.__d123b2LiveUi.current.paidRequests = 0;
      g.__d123b2LiveUi.current.result = {
        ok: false,
        paidHttpStatus: null,
        jamboOk: false,
        serviceBody: null,
        settlementVerified: false,
        settlement: null,
        txHash: null,
        explorerUrl: null,
        signedAttempts: 0,
        paidRequests: 0,
        gateOpen: false,
        experimentalActive: false,
        notes: ["complete failed: INVALID_SIGNATURE"],
      };
    }
    const snap = getLiveUiExecutionSnapshot();
    expect(snap.confirmed).toBe(false);
    expect(snap.gateOpen).toBe(false);
    expect(snap.recoverableUnpaidFailure).toBe(true);
  });

  it("rejects ordinary client live override on confirm action", async () => {
    const result = await actionConfirmFreshLiveAuthorizationTerms({
      approvalFingerprint: "deadbeef",
      confirmedBy: "product-owner",
      // @ts-expect-error intentional
      openGate: true,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects wrong payer on live prep after confirm", async () => {
    const loaded = await loadInjectedQuote();
    if (!loaded.ok) throw new Error("load failed");
    confirmFreshLiveAuthorizationTerms({
      approvalFingerprint: loaded.context.approvalFingerprint,
      confirmedBy: "product-owner",
    });
    const prep = await actionPrepareLiveBrowserX402Signing({
      payer: "0x1111111111111111111111111111111111111111",
    });
    expect(prep.ok).toBe(false);
    closeLiveUiExecutionPermission("test cleanup");
  });

  it("second unsigned challenge without injection is refused", async () => {
    const first = await loadInjectedQuote();
    expect(first.ok).toBe(true);
    // Same rule as actionLoadFinalFreshLiveQuote({}) — no envelope, no refresh auth.
    const second = await loadFinalFreshLiveQuote({
      evidenceDir: testEvidenceDir,
    });
    expect(second.ok).toBe(false);
  });

  it("refuses second executable signing after milestone counter is spent", async () => {
    const loaded = await loadInjectedQuote();
    if (!loaded.ok) throw new Error("load failed");
    confirmFreshLiveAuthorizationTerms({
      approvalFingerprint: loaded.context.approvalFingerprint,
      confirmedBy: "product-owner",
    });
    const g = globalThis as typeof globalThis & {
      __d123b2LiveUi?: {
        current: { executableSigningRequests: 0 | 1 };
      };
    };
    if (!g.__d123b2LiveUi) throw new Error("missing live state");
    g.__d123b2LiveUi.current.executableSigningRequests = 1;
    const prep = await prepareLiveBrowserUiSigning({
      payer: APPROVED_LIVE_PAYER,
    });
    expect(prep.ok).toBe(false);
    if (!prep.ok) {
      expect(prep.error).toMatch(/executable signing request already issued/i);
    }
    closeLiveUiExecutionPermission("test cleanup");
  });
});

describe("D12.3-B2 panel live controls", () => {
  it("exposes confirm + authorize live path (not assess-only)", () => {
    const panel = readFileSync(
      join(process.cwd(), "components/BrowserWalletPaymentPanel.tsx"),
      "utf8",
    );
    const paymentCard = readFileSync(
      join(process.cwd(), "components/PaymentReviewCard.tsx"),
      "utf8",
    );
    expect(panel).toMatch(/actionLoadFinalFreshLiveQuote/);
    expect(panel).toMatch(/actionConfirmFreshLiveAuthorizationTerms/);
    expect(panel).toMatch(/actionPrepareLiveBrowserX402Signing/);
    expect(panel).toMatch(/actionCompleteLiveBrowserX402Signing/);
    expect(panel).toMatch(/browser-wallet-confirm-fresh-terms/);
    expect(panel).toMatch(/PaymentReviewCard/);
    expect(paymentCard).toMatch(/browser-wallet-live-auth-context/);
    expect(paymentCard).toMatch(/browser-wallet-live-auth-pending/);
    expect(panel).toMatch(/browser-wallet-live-hire-steps/);
    expect(panel).toMatch(/I confirm these fresh terms/);
    expect(panel).toMatch(/confirmEnabled/);
    expect(panel).toMatch(/recoverableUnpaidFailure/);
    expect(panel).toMatch(/Authorize payment/);
    expect(panel).toMatch(/actionLoadFinalFreshLiveQuote|actionLoadAgent402MainnetFreshQuote/);
    expect(panel).toMatch(/browser-wallet-secondary-controls/);
  });

  it("refuses network refresh after on-disk B2 quote without refresh auth", async () => {
    const prevOffline = process.env.AGENTHIRE_D123B2_OFFLINE_SURFACE;
    const prevRefresh = process.env.AGENTHIRE_D123B2_REFRESH_AUTHORIZED;
    delete process.env.AGENTHIRE_D123B2_OFFLINE_SURFACE;
    delete process.env.AGENTHIRE_D123B2_REFRESH_AUTHORIZED;
    mkdirSync(testEvidenceDir, { recursive: true });
    writeFileSync(
      join(testEvidenceDir, "b2-unsigned-challenge.spent.json"),
      `${JSON.stringify({ source: "network", spentAtIso: new Date().toISOString() })}\n`,
    );
    // Stale final quote must not rehydrate into a successful load.
    writeFileSync(
      join(testEvidenceDir, "b2-final-quote.json"),
      `${JSON.stringify({
        httpStatus: 402,
        timestampIso: "2020-01-01T00:00:00.000Z",
        timestampCst: "stale",
        envelope: { x402Version: 2, accepts: [] },
        quote: { ok: false },
        signed: false,
        paid: false,
      })}\n`,
    );
    try {
      const refused = await loadFinalFreshLiveQuote({
        evidenceDir: testEvidenceDir,
      });
      expect(refused.ok).toBe(false);
      if (!refused.ok) {
        expect(refused.error).toMatch(
          /awaiting Product Owner authorization|already spent/i,
        );
      }
    } finally {
      if (prevOffline === undefined) {
        delete process.env.AGENTHIRE_D123B2_OFFLINE_SURFACE;
      } else {
        process.env.AGENTHIRE_D123B2_OFFLINE_SURFACE = prevOffline;
      }
      if (prevRefresh === undefined) {
        delete process.env.AGENTHIRE_D123B2_REFRESH_AUTHORIZED;
      } else {
        process.env.AGENTHIRE_D123B2_REFRESH_AUTHORIZED = prevRefresh;
      }
    }
  });
});

describe("D13.3 isolation — historical B2/R1 evidence preserved", () => {
  it("real d123b spent markers remain on disk (not cleared by tests)", () => {
    expect(
      existsSync(join(REAL_EVIDENCE_DIR, "b2-r1-signing-request.spent.json")),
    ).toBe(true);
    expect(
      existsSync(join(REAL_EVIDENCE_DIR, "b2-unsigned-challenge.spent.json")),
    ).toBe(true);
    expect(existsSync(join(REAL_EVIDENCE_DIR, "b2-live-harness"))).toBe(true);
  });

  it("pointing load at real evidenceDir refuses while isolated tmp still loads", async () => {
    const realRefused = await loadFinalFreshLiveQuote({
      evidenceDir: REAL_EVIDENCE_DIR,
      envelope,
      nowIso: new Date().toISOString(),
    });
    expect(realRefused.ok).toBe(false);
    if (!realRefused.ok) {
      expect(realRefused.error).toMatch(
        /executable signing request already issued/i,
      );
    }

    // Reset in-memory state; isolated tmp must still accept injected quote.
    resetLiveUiExecutionForTests();
    const isolated = await loadFinalFreshLiveQuote({
      evidenceDir: testEvidenceDir,
      envelope,
      nowIso: new Date().toISOString(),
    });
    expect(isolated.ok).toBe(true);

    // Markers untouched.
    expect(
      existsSync(join(REAL_EVIDENCE_DIR, "b2-r1-signing-request.spent.json")),
    ).toBe(true);
  });
});
