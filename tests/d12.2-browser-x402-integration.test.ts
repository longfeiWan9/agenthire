/**
 * D12.2 / D12.2-B — Architecture A browser↔server x402 buyer bridge (offline).
 * EIP712_CRYPTO_VERIFY / INJECTED_OFFLINE_TRANSPORT_ONLY / GATE_CLOSED /
 * ISOLATED_TEST_SIGNER_ONLY / NO_REAL_WALLET_SIGNING / NO_LIVE_PAYMENT.
 */

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BROWSER_X402_BRIDGE_MODE,
  CLOSED_LIVE_EXECUTION_GATE,
  FORBIDDEN_HISTORICAL_APPROVAL_FINGERPRINTS,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  assessBrowserPaymentSigningAvailability,
  completeBrowserX402Signing,
  createIsolatedTestSigner,
  createProcessLocalBrowserSigningSessionStore,
  openAttemptLedger,
  openDurableAuthConsumptionStore,
  prepareBrowserX402Signing,
  rejectUntrustedBrowserX402ClientFlags,
  resetAttemptLedgerForTests,
  resetDefaultBrowserSigningSessionStoreForTests,
  resetDurableAuthConsumptionStoreForTests,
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

function freshApprovalFingerprint(seed: string): string {
  return `d122fresh${seed}`.padEnd(32, "0").slice(0, 32);
}

function tempDir(label: string): string {
  return mkdtempSync(join(tmpdir(), `agenthire-d122-${label}-`));
}

function tempLedgerPath(label: string): string {
  return join(tempDir(label), "attempt-ledger.json");
}

function tempDurable(label: string) {
  const path = join(tempDir(label), "durable-auth.json");
  resetDurableAuthConsumptionStoreForTests(path);
  return openDurableAuthConsumptionStore(path);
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
    const durableAuth = tempDurable("prep");
    const signer = createIsolatedTestSigner();

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: freshApprovalFingerprint("prep1"),
      ledger,
      sessionStore: store,
      durableAuthStore: durableAuth,
    });

    expect(prepared.mode).toBe(BROWSER_X402_BRIDGE_MODE);
    expect(prepared.liveGateOpen).toBe(false);
    expect(prepared.paymentReady).toBe(false);
    expect(prepared.synthetic).toBe(false);
    expect(prepared.typedData.primaryType).toBe("TransferWithAuthorization");
    validateEip3009TypedDataForPin(pinned, prepared.typedData);
    expect(prepared.session.phase).toBe("AWAITING_SIGNATURE");
    expect(prepared.session.nonce).toMatch(/^0x[0-9a-fA-F]+$/);
    expect(prepared.session.validAfter).toBe("0");
    expect(Number(prepared.session.validBefore)).toBeGreaterThan(0);
    expect(store.durableAcrossRestart).toBe(false);
    expect(durableAuth.durableAcrossRestart).toBe(true);
  });

  it("completes the same SDK invocation with crypto signature + wire echo", async () => {
    const ledgerPath = tempLedgerPath("complete");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const store = createProcessLocalBrowserSigningSessionStore();
    const durableAuth = tempDurable("complete");
    const signer = createIsolatedTestSigner();

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: freshApprovalFingerprint("complete1"),
      ledger,
      sessionStore: store,
      durableAuthStore: durableAuth,
    });

    const signature = await signer.signTypedData(prepared.typedData);
    const completed = await completeBrowserX402Signing({
      sessionId: prepared.session.sessionId,
      signature,
      sessionStore: store,
      durableAuthStore: durableAuth,
      signatureVerification: "eip712-crypto",
    });

    expect(completed.signerCalls).toBe(1);
    expect(completed.cryptoVerified).toBe(true);
    expect(completed.paymentSignatureHeader.length).toBeGreaterThan(20);
    expect(completed.wirePayTo).toBe(pinned.wirePayTo);
    expect(completed.wireAsset).toBe(pinned.wireAsset);
    expect(String(completed.sdkAccepted.payTo)).toBe(pinned.wirePayTo);
    expect(String(completed.sdkAccepted.asset)).toBe(pinned.wireAsset);
    expect(completed.session.phase).toBe("PAYLOAD_READY");
    expect(completed.session.oneShotConsumed).toBe(true);
    expect(completed.livePayment).toBe(false);
    expect(completed.durableConsumed).toBe(true);
  });
});

describe("D12.2 B/C — session binding + one-shot attempt integrity", () => {
  it("binds session to attempt/payer/wire/quote fingerprints (browser cannot redefine)", async () => {
    const ledgerPath = tempLedgerPath("bind");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const store = createProcessLocalBrowserSigningSessionStore();
    const durableAuth = tempDurable("bind");
    const signer = createIsolatedTestSigner();
    const fp = freshApprovalFingerprint("bind1");

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: fp,
      hireId: "hire-d122-test",
      ledger,
      sessionStore: store,
      durableAuthStore: durableAuth,
    });

    const b = prepared.session.binding;
    expect(b.hireId).toBe("hire-d122-test");
    expect(b.attemptId).toBe(prepared.attempt.attemptId);
    expect(b.payer).toBe(signer.address);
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
    const durableAuth = tempDurable("oneshot");
    const signer = createIsolatedTestSigner();

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: freshApprovalFingerprint("oneshot1"),
      ledger,
      sessionStore: store,
      durableAuthStore: durableAuth,
    });

    const signature = await signer.signTypedData(prepared.typedData);
    await completeBrowserX402Signing({
      sessionId: prepared.session.sessionId,
      signature,
      sessionStore: store,
      durableAuthStore: durableAuth,
    });

    await expect(
      completeBrowserX402Signing({
        sessionId: prepared.session.sessionId,
        signature,
        sessionStore: store,
        durableAuthStore: durableAuth,
      }),
    ).rejects.toMatchObject({
      code: expect.stringMatching(
        /ONE_SHOT_CONSUMED|CONCURRENT_COMPLETE|INVALID_PHASE|ALREADY_CONSUMED|SIGNATURE_REJECTED/,
      ),
    });
  });

  it("refuses second reserve on same approval+binding (ledger one-shot)", async () => {
    const ledgerPath = tempLedgerPath("ledger");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const store = createProcessLocalBrowserSigningSessionStore();
    const durableAuth = tempDurable("ledger");
    const signer = createIsolatedTestSigner();
    const fp = freshApprovalFingerprint("ledger1");

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: fp,
      ledger,
      sessionStore: store,
      durableAuthStore: durableAuth,
    });

    const signature = await signer.signTypedData(prepared.typedData);
    await completeBrowserX402Signing({
      sessionId: prepared.session.sessionId,
      signature,
      sessionStore: store,
      durableAuthStore: durableAuth,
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
        payer: signer.address,
        approvalFingerprint: fp,
        ledger,
        sessionStore: createProcessLocalBrowserSigningSessionStore(),
        durableAuthStore: durableAuth,
      }),
    ).rejects.toThrow(
      /binding already consumed|BINDING_ALREADY_OPEN|already consumed|already reserved/i,
    );
  });

  it("cancel rejects deferred continuation", async () => {
    const ledgerPath = tempLedgerPath("cancel");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const store = createProcessLocalBrowserSigningSessionStore();
    const durableAuth = tempDurable("cancel");
    const signer = createIsolatedTestSigner();

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: freshApprovalFingerprint("cancel1"),
      ledger,
      sessionStore: store,
      durableAuthStore: durableAuth,
    });

    store.cancel(prepared.session.sessionId, "user-cancel");
    expect(store.get(prepared.session.sessionId).phase).toBe("CANCELLED");

    const signature = await signer.signTypedData(prepared.typedData);
    await expect(
      completeBrowserX402Signing({
        sessionId: prepared.session.sessionId,
        signature,
        sessionStore: store,
        durableAuthStore: durableAuth,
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
    const durableAuth = tempDurable("wire");
    const signer = createIsolatedTestSigner();
    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: freshApprovalFingerprint("wire1"),
      ledger,
      sessionStore: store,
      durableAuthStore: durableAuth,
    });
    const signature = await signer.signTypedData(prepared.typedData);
    const completed = await completeBrowserX402Signing({
      sessionId: prepared.session.sessionId,
      signature,
      sessionStore: store,
      durableAuthStore: durableAuth,
    });
    expect(completed.wirePayTo).toBe(pinned.wirePayTo);
    expect(completed.wireAsset).toBe(pinned.wireAsset);
    expect(completed.cryptoVerified).toBe(true);
  });

  it("rejects historical consumed approval fingerprints", async () => {
    const ledgerPath = tempLedgerPath("hist");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const durableAuth = tempDurable("hist");
    const signer = createIsolatedTestSigner();
    for (const prefix of FORBIDDEN_HISTORICAL_APPROVAL_FINGERPRINTS) {
      await expect(
        prepareBrowserX402Signing({
          envelope,
          pinnedOffer: pinned,
          payer: signer.address,
          approvalFingerprint: `${prefix}${"ab".repeat(12)}`,
          ledger,
          sessionStore: createProcessLocalBrowserSigningSessionStore(),
          durableAuthStore: durableAuth,
        }),
      ).rejects.toMatchObject({ code: "HISTORICAL_FINGERPRINT_FORBIDDEN" });
    }
  });

  it("rejects synthetic sentinel under EIP-712 crypto verify (sentinel ≠ crypto)", async () => {
    const ledgerPath = tempLedgerPath("nonsynth");
    resetAttemptLedgerForTests(ledgerPath);
    const ledger = openAttemptLedger(ledgerPath);
    const store = createProcessLocalBrowserSigningSessionStore();
    const durableAuth = tempDurable("nonsynth");
    const signer = createIsolatedTestSigner();
    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: freshApprovalFingerprint("nonsynth1"),
      ledger,
      sessionStore: store,
      durableAuthStore: durableAuth,
    });
    await expect(
      completeBrowserX402Signing({
        sessionId: prepared.session.sessionId,
        signature: SYNTHETIC_EIP3009_SIGNATURE,
        sessionStore: store,
        durableAuthStore: durableAuth,
        signatureVerification: "eip712-crypto",
      }),
    ).rejects.toMatchObject({ code: "SIGNATURE_REJECTED" });
  });
});

describe("D12.2 F — offline E2E with mock EIP-1193 + crypto + injected transport", () => {
  it("runs full Architecture A offline journey (not live verified)", async () => {
    const ledgerPath = tempLedgerPath("e2e");
    const durableAuthPath = join(tempDir("e2e-auth"), "durable-auth.json");
    resetDurableAuthConsumptionStoreForTests(durableAuthPath);
    const signer = createIsolatedTestSigner();
    const mockProvider = createMockEip1193Provider({
      accounts: [signer.address],
      chainId: 84532,
      signResponse: async (args) => {
        // Provider returns crypto signature from isolated test key.
        const params = args.params as unknown[];
        const raw = params[1];
        const td =
          typeof raw === "string" ? (JSON.parse(raw) as Parameters<typeof signer.signTypedData>[0]) : raw;
        return signer.signTypedData(td as never);
      },
    });

    const result = await runBrowserX402OfflineJourney({
      envelope,
      payer: signer.address,
      approvalFingerprint: freshApprovalFingerprint("e2e1"),
      hireId: "hire-offline-e2e",
      ledgerPath,
      durableAuthPath,
      signatureVerification: "eip712-crypto",
      signTypedData: async (typedData) => {
        const payload = serializeTypedDataForEip1193(typedData);
        const raw = await mockProvider.request({
          method: "eth_signTypedData_v4",
          params: [signer.address, payload],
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
          from: signer.address,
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
    expect(result.cryptoVerified).toBe(true);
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

  it("documents process-local continuation vs durable one-shot consumption", () => {
    const store = createProcessLocalBrowserSigningSessionStore();
    expect(store.kind).toBe("process-local");
    expect(store.durableAcrossRestart).toBe(false);
    const durable = tempDurable("doc");
    expect(durable.kind).toBe("file-local");
    expect(durable.durableAcrossRestart).toBe(true);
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
  });
});
