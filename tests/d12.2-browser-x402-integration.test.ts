/**
 * D12.2 — Architecture A browser↔server x402 buyer bridge (offline).
 * SYNTHETIC_SIGNER_ONLY / INJECTED_OFFLINE_TRANSPORT_ONLY / GATE_CLOSED /
 * NO_REAL_WALLET_SIGNING / NO_LIVE_PAYMENT.
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
  BROWSER_X402_BRIDGE_MODE,
  CLOSED_LIVE_EXECUTION_GATE,
  FORBIDDEN_HISTORICAL_APPROVAL_FINGERPRINTS,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  assessBrowserPaymentSigningAvailability,
  completeBrowserX402Signing,
  createProcessLocalBrowserSigningSessionStore,
  openAttemptLedger,
  prepareBrowserX402Signing,
  rejectUntrustedBrowserX402ClientFlags,
  resetAttemptLedgerForTests,
  resetDefaultBrowserSigningSessionStoreForTests,
  runBrowserX402OfflineJourney,
  serializeTypedDataForEip1193,
  submitBrowserX402OfflineTransport,
  validateEip3009TypedDataForPin,
} from "../src/payment/execution-prep/index.ts";
import {
  SYNTHETIC_EIP3009_SIGNATURE,
  pinExactEip3009Offer,
  toSdkPaymentRequirements,
} from "../src/payment/x402-buyer/index.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";
import { sanitizeClientApplicationHirePayload } from "../src/ui/application-hire-boundary.ts";
import {
  createMockEip1193Provider,
} from "../src/ui/browser-wallet-eip1193.ts";
import { BrowserSigningSessionError } from "../src/payment/execution-prep/browser-signing-session.ts";
import { BrowserX402BridgeError } from "../src/payment/execution-prep/browser-x402-bridge.ts";

const envelope = JSON.parse(
  readFileSync(
    join(
      process.cwd(),
      "docs/day9/evidence/d92a/d92a-jambo-unpaid-challenge.payment-required.decoded.json",
    ),
    "utf8",
  ),
) as PaymentRequiredEnvelope;

const pinned = pinExactEip3009Offer({
  offer: envelope.accepts[0]!,
  resourceUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
});

const payer = "0x1111111111111111111111111111111111111111" as const;

function freshApprovalFingerprint(seed: string): string {
  // Deterministic non-historical fingerprint for offline tests.
  return `d122fresh${seed}`.padEnd(32, "0").slice(0, 32);
}

function tempLedgerPath(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `agenthire-d122-${label}-`));
  return join(dir, "attempt-ledger.json");
}

afterEach(() => {
  resetDefaultBrowserSigningSessionStoreForTests();
});

describe("D12.2 A — SDK deferred continuation (ExactEvmScheme @2.32)", () => {
  it("prepares exact typed-data from one suspended createPaymentPayload", async () => {
    const ledgerPath = tempLedgerPath("prep");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const store = createProcessLocalBrowserSigningSessionStore();

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer,
      approvalFingerprint: freshApprovalFingerprint("prep1"),
      ledger,
      sessionStore: store,
    });

    expect(prepared.mode).toBe(BROWSER_X402_BRIDGE_MODE);
    expect(prepared.liveGateOpen).toBe(false);
    expect(prepared.paymentReady).toBe(false);
    expect(prepared.synthetic).toBe(true);
    expect(prepared.typedData.primaryType).toBe("TransferWithAuthorization");
    validateEip3009TypedDataForPin(pinned, prepared.typedData);
    expect(prepared.session.phase).toBe("AWAITING_SIGNATURE");
    expect(prepared.session.nonce).toMatch(/^0x[0-9a-fA-F]+$/);
    expect(prepared.session.validAfter).toBe("0");
    expect(Number(prepared.session.validBefore)).toBeGreaterThan(0);
    expect(store.durableAcrossRestart).toBe(false);
  });

  it("completes the same SDK invocation with synthetic signature + wire echo", async () => {
    const ledgerPath = tempLedgerPath("complete");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const store = createProcessLocalBrowserSigningSessionStore();

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer,
      approvalFingerprint: freshApprovalFingerprint("complete1"),
      ledger,
      sessionStore: store,
    });

    const completed = await completeBrowserX402Signing({
      sessionId: prepared.session.sessionId,
      signature: SYNTHETIC_EIP3009_SIGNATURE,
      sessionStore: store,
    });

    expect(completed.signerCalls).toBe(1);
    expect(completed.paymentSignatureHeader.length).toBeGreaterThan(20);
    expect(completed.wirePayTo).toBe(pinned.wirePayTo);
    expect(completed.wireAsset).toBe(pinned.wireAsset);
    expect(String(completed.sdkAccepted.payTo)).toBe(pinned.wirePayTo);
    expect(String(completed.sdkAccepted.asset)).toBe(pinned.wireAsset);
    expect(completed.session.phase).toBe("PAYLOAD_READY");
    expect(completed.session.oneShotConsumed).toBe(true);
    expect(completed.livePayment).toBe(false);
  });
});

describe("D12.2 B/C — session binding + one-shot attempt integrity", () => {
  it("binds session to attempt/payer/wire/quote fingerprints (browser cannot redefine)", async () => {
    const ledgerPath = tempLedgerPath("bind");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const store = createProcessLocalBrowserSigningSessionStore();
    const fp = freshApprovalFingerprint("bind1");

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer,
      approvalFingerprint: fp,
      hireId: "hire-d122-test",
      ledger,
      sessionStore: store,
    });

    const b = prepared.session.binding;
    expect(b.hireId).toBe("hire-d122-test");
    expect(b.attemptId).toBe(prepared.attempt.attemptId);
    expect(b.payer).toBe(payer);
    expect(b.wirePayTo).toBe(pinned.wirePayTo);
    expect(b.wireAsset).toBe(pinned.wireAsset);
    expect(b.approvalFingerprint).toBe(fp);
    expect(b.quoteFingerprint.length).toBe(64);
    expect(b.providerKey).toBe(JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey);
    expect(b.scheme).toBe("exact");
  });

  it("refuses duplicate complete / concurrent complete / refresh of consumed session", async () => {
    const ledgerPath = tempLedgerPath("oneshot");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const store = createProcessLocalBrowserSigningSessionStore();

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer,
      approvalFingerprint: freshApprovalFingerprint("oneshot1"),
      ledger,
      sessionStore: store,
    });

    await completeBrowserX402Signing({
      sessionId: prepared.session.sessionId,
      signature: SYNTHETIC_EIP3009_SIGNATURE,
      sessionStore: store,
    });

    await expect(
      completeBrowserX402Signing({
        sessionId: prepared.session.sessionId,
        signature: SYNTHETIC_EIP3009_SIGNATURE,
        sessionStore: store,
      }),
    ).rejects.toMatchObject({
      code: expect.stringMatching(/ONE_SHOT_CONSUMED|CONCURRENT_COMPLETE|INVALID_PHASE/),
    });
  });

  it("refuses second reserve on same approval+binding (ledger one-shot)", async () => {
    const ledgerPath = tempLedgerPath("ledger");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const store = createProcessLocalBrowserSigningSessionStore();
    const fp = freshApprovalFingerprint("ledger1");

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer,
      approvalFingerprint: fp,
      ledger,
      sessionStore: store,
    });

    await completeBrowserX402Signing({
      sessionId: prepared.session.sessionId,
      signature: SYNTHETIC_EIP3009_SIGNATURE,
      sessionStore: store,
    });

    await submitBrowserX402OfflineTransport({
      sessionId: prepared.session.sessionId,
      attempt: prepared.attempt,
      ledger,
      paymentSignatureHeader: store.get(prepared.session.sessionId)
        .paymentSignatureHeader!,
      sessionStore: store,
    });

    await expect(
      prepareBrowserX402Signing({
        envelope,
        pinnedOffer: pinned,
        payer,
        approvalFingerprint: fp,
        ledger,
        sessionStore: createProcessLocalBrowserSigningSessionStore(),
      }),
    ).rejects.toThrow(/binding already consumed|BINDING_ALREADY_OPEN/);
  });

  it("cancel rejects deferred continuation", async () => {
    const ledgerPath = tempLedgerPath("cancel");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const store = createProcessLocalBrowserSigningSessionStore();

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer,
      approvalFingerprint: freshApprovalFingerprint("cancel1"),
      ledger,
      sessionStore: store,
    });

    store.cancel(prepared.session.sessionId, "user-cancel");
    expect(store.get(prepared.session.sessionId).phase).toBe("CANCELLED");

    await expect(
      completeBrowserX402Signing({
        sessionId: prepared.session.sessionId,
        signature: SYNTHETIC_EIP3009_SIGNATURE,
        sessionStore: store,
      }),
    ).rejects.toBeInstanceOf(BrowserSigningSessionError);
  });
});

describe("D12.2 D/E — typed-data validation + wire-casing + scope", () => {
  it("preserves wirePayTo/wireAsset through pin → SDK accepted", async () => {
    const sdk = toSdkPaymentRequirements(pinned);
    expect(sdk.payTo).toBe(pinned.wirePayTo);
    expect(sdk.asset).toBe(pinned.wireAsset);
    expect(pinned.wirePayTo.length).toBeGreaterThan(0);
    expect(pinned.wireAsset.length).toBeGreaterThan(0);

    const ledgerPath = tempLedgerPath("wire");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const store = createProcessLocalBrowserSigningSessionStore();
    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer,
      approvalFingerprint: freshApprovalFingerprint("wire1"),
      ledger,
      sessionStore: store,
    });
    const completed = await completeBrowserX402Signing({
      sessionId: prepared.session.sessionId,
      signature: SYNTHETIC_EIP3009_SIGNATURE,
      sessionStore: store,
    });
    expect(completed.wirePayTo).toBe(pinned.wirePayTo);
    expect(completed.wireAsset).toBe(pinned.wireAsset);
  });

  it("rejects historical consumed approval fingerprints", async () => {
    const ledgerPath = tempLedgerPath("hist");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    for (const prefix of FORBIDDEN_HISTORICAL_APPROVAL_FINGERPRINTS) {
      await expect(
        prepareBrowserX402Signing({
          envelope,
          pinnedOffer: pinned,
          payer,
          approvalFingerprint: `${prefix}${"ab".repeat(12)}`,
          ledger,
          sessionStore: createProcessLocalBrowserSigningSessionStore(),
        }),
      ).rejects.toMatchObject({ code: "HISTORICAL_FINGERPRINT_FORBIDDEN" });
    }
  });

  it("rejects non-synthetic signatures in offline bridge", async () => {
    const ledgerPath = tempLedgerPath("nonsynth");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const store = createProcessLocalBrowserSigningSessionStore();
    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer,
      approvalFingerprint: freshApprovalFingerprint("nonsynth1"),
      ledger,
      sessionStore: store,
    });
    await expect(
      completeBrowserX402Signing({
        sessionId: prepared.session.sessionId,
        signature: ("0x" + "22".repeat(65)) as `0x${string}`,
        sessionStore: store,
      }),
    ).rejects.toMatchObject({ code: "SIGNATURE_REJECTED" });
  });
});

describe("D12.2 F — offline E2E with mock EIP-1193 + injected transport", () => {
  it("runs full Architecture A offline journey (not live verified)", async () => {
    const ledgerPath = tempLedgerPath("e2e");
    const mockProvider = createMockEip1193Provider({
      accounts: [payer],
      chainId: 84532,
      signResponse: SYNTHETIC_EIP3009_SIGNATURE,
    });

    const result = await runBrowserX402OfflineJourney({
      envelope,
      payer,
      approvalFingerprint: freshApprovalFingerprint("e2e1"),
      hireId: "hire-offline-e2e",
      ledgerPath,
      signTypedData: async (typedData) => {
        const payload = serializeTypedDataForEip1193(typedData);
        const raw = await mockProvider.request({
          method: "eth_signTypedData_v4",
          params: [payer, payload],
        });
        return raw as `0x${string}`;
      },
      settlementFixture: {
        network: "eip155:84532",
        txHash:
          "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
        status: "success",
        transfer: {
          asset: pinned.asset,
          from: payer,
          to: pinned.payTo,
          amountAtomic: pinned.amount,
        },
      },
    });

    expect(result.labeledOffline).toBe(true);
    expect(result.liveVerified).toBe(false);
    expect(result.liveGateOpen).toBe(false);
    expect(result.paymentReady).toBe(false);
    expect(result.optionBActive).toBe(false);
    expect(result.session.phase).toBe("SETTLED_FIXTURE");
    expect(result.attempt.status).toBe("completed");
    expect(result.transportResult.status).toBe(200);
    expect(result.transportResult.networkIssued).toBe(false);
    expect(result.settlement.verified).toBe(true);
    expect(result.settlement.settlementClaimedByAgentHire).toBe(false);
    expect(mockProvider.signTypedDataCalls.length).toBe(1);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
  });
});

describe("D12.2 G/H — UI gate + untrusted client flags", () => {
  it("keeps real authorize unavailable while gate closed", () => {
    const availability = assessBrowserPaymentSigningAvailability({
      gate: CLOSED_LIVE_EXECUTION_GATE,
      walletConnected: true,
      jamboNetworkReady: true,
    });
    expect(availability.canPromptWallet).toBe(false);
    expect(availability.paymentReady).toBe(false);
    expect(availability.code).toBe("GATE_CLOSED");
  });

  it("rejects untrusted client payment/LLM flags at bridge + hire boundary", () => {
    expect(() =>
      rejectUntrustedBrowserX402ClientFlags({
        paymentReady: true,
        liveGateOpen: true,
      }),
    ).toThrow(BrowserX402BridgeError);

    const sanitized = sanitizeClientApplicationHirePayload({
      text: "demo",
      paymentReady: true,
      liveGateOpen: true,
      optionBActive: true,
      openAiApiKey: "sk-test",
    });
    expect(sanitized.rejectedClientFields).toEqual(
      expect.arrayContaining([
        "paymentReady",
        "liveGateOpen",
        "optionBActive",
        "openAiApiKey",
      ]),
    );
  });

  it("documents process-local restart gap (not durable)", () => {
    const store = createProcessLocalBrowserSigningSessionStore();
    expect(store.kind).toBe("process-local");
    expect(store.durableAcrossRestart).toBe(false);
  });
});

describe("D12.2 I — CLOSED gate + Option B inactive invariants", () => {
  it("default gate remains closed; Option B inactive", () => {
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.optionBActive).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.realSigningAuthorized).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.livePaymentAuthorized).toBe(false);
  });

  it("Jambo smoke scope constants unchanged", () => {
    expect(JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey).toBe(
      "eip155:84532/jambo/368",
    );
    expect(JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic).toBe("1000");
    expect(JAMBO_SEPOLIA_SMOKE_SCOPE.method).toBe("GET");
    expect(JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl).toContain("/api/demo");
  });
});
