/**
 * D12.2-B — Browser integration completion & live readiness hardening.
 * EIP712_CRYPTO_VERIFY / NEXT_SERVER_BOUNDARY / DURABLE_ONE_SHOT /
 * GUARDED_LIVE_INACTIVE / GATE_CLOSED / NO_LIVE_PAYMENT.
 */

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  assessGuardedLiveBrowserBuyerReadiness,
  attemptGuardedLiveBrowserBuyer,
  completeBrowserX402Signing,
  createIsolatedTestSigner,
  createMockGuardedSignerAdapter,
  createProcessLocalBrowserSigningSessionStore,
  durableAuthConsumptionKey,
  normalizeEip712TypedDataForVerify,
  openAttemptLedger,
  openDurableAuthConsumptionStore,
  prepareBrowserX402Signing,
  resetAttemptLedgerForTests,
  resetDefaultBrowserSigningSessionStoreForTests,
  resetDurableAuthConsumptionStoreForTests,
  verifyEip712PaymentSignature,
  createActiveJamboExperimentalPermission,
  createInactiveJamboExperimentalPermission,
} from "../src/payment/execution-prep/index.ts";
import {
  SYNTHETIC_EIP3009_SIGNATURE,
  pinExactEip3009Offer,
} from "../src/payment/x402-buyer/index.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";
import {
  actionAssessBrowserX402AuthorizeAvailability,
  actionCompleteBrowserX402OfflineSigning,
  actionPrepareBrowserX402OfflineSigning,
  actionRunBrowserX402OfflineFixtureJourney,
} from "../src/ui/browser-x402-actions.ts";
import { Eip712SignatureVerifyError } from "../src/payment/execution-prep/eip712-signature-verify.ts";
import { GuardedLiveBrowserBuyerError } from "../src/payment/execution-prep/guarded-live-browser-buyer.ts";

const REPO = process.cwd();
const envelope = JSON.parse(
  readFileSync(
    join(
      REPO,
      "docs/day9/evidence/d92a/d92a-jambo-unpaid-challenge.payment-required.decoded.json",
    ),
    "utf8",
  ),
) as PaymentRequiredEnvelope;

const pinned = pinExactEip3009Offer({
  offer: envelope.accepts[0]!,
  resourceUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
});

function freshFp(seed: string): string {
  return `d122bfresh${seed}`.padEnd(32, "0").slice(0, 32);
}

function tempPaths(label: string) {
  const dir = mkdtempSync(join(tmpdir(), `agenthire-d122b-${label}-`));
  const ledgerPath = join(dir, "attempt-ledger.json");
  const durablePath = join(dir, "durable-auth.json");
  resetAttemptLedgerForTests(ledgerPath);
  resetDurableAuthConsumptionStoreForTests(durablePath);
  return {
    ledgerPath,
    durablePath,
    ledger: openAttemptLedger(ledgerPath),
    durableAuth: openDurableAuthConsumptionStore(durablePath),
    store: createProcessLocalBrowserSigningSessionStore(),
  };
}

afterEach(() => {
  resetDefaultBrowserSigningSessionStoreForTests();
});

describe("D12.2-B A — deferred ExactEvmScheme continuation preserved", () => {
  it("still suspends one createPaymentPayload across prep→crypto-complete", async () => {
    const ctx = tempPaths("cont");
    const signer = createIsolatedTestSigner();
    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: freshFp("cont1"),
      ledger: ctx.ledger,
      sessionStore: ctx.store,
      durableAuthStore: ctx.durableAuth,
    });
    expect(prepared.session.phase).toBe("AWAITING_SIGNATURE");
    const sig = await signer.signTypedData(prepared.typedData);
    const completed = await completeBrowserX402Signing({
      sessionId: prepared.session.sessionId,
      signature: sig,
      sessionStore: ctx.store,
      durableAuthStore: ctx.durableAuth,
    });
    expect(completed.cryptoVerified).toBe(true);
    expect(completed.signerCalls).toBe(1);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
  });
});

describe("D12.2-B B — cryptographic EIP-712 verification", () => {
  it("verifies isolated-test signature and rejects sentinel / wrong signer / amount / domain / expiry / replay", async () => {
    const ctx = tempPaths("crypto");
    const signer = createIsolatedTestSigner();
    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: freshFp("crypto1"),
      ledger: ctx.ledger,
      sessionStore: ctx.store,
      durableAuthStore: ctx.durableAuth,
    });

    const goodSig = await signer.signTypedData(prepared.typedData);
    const verified = await verifyEip712PaymentSignature({
      typedData: prepared.typedData,
      signature: goodSig,
      expectedPayer: signer.address,
      expectedTypedDataFingerprint: prepared.typedDataFingerprint,
    });
    expect(verified.cryptoVerified).toBe(true);
    expect(verified.sentinelRejected).toBe(true);

    await expect(
      verifyEip712PaymentSignature({
        typedData: prepared.typedData,
        signature: SYNTHETIC_EIP3009_SIGNATURE,
        expectedPayer: signer.address,
        expectedTypedDataFingerprint: prepared.typedDataFingerprint,
      }),
    ).rejects.toMatchObject({ code: "SENTINEL_NOT_CRYPTO" });

    const other = createIsolatedTestSigner();
    const wrongSignerSig = await other.signTypedData(prepared.typedData);
    await expect(
      verifyEip712PaymentSignature({
        typedData: prepared.typedData,
        signature: wrongSignerSig,
        expectedPayer: signer.address,
        expectedTypedDataFingerprint: prepared.typedDataFingerprint,
      }),
    ).rejects.toBeInstanceOf(Eip712SignatureVerifyError);

    const n = normalizeEip712TypedDataForVerify(prepared.typedData);
    const amountTampered = {
      ...prepared.typedData,
      message: { ...prepared.typedData.message, value: "9999" },
    };
    const amountSig = await signer.signTypedData(amountTampered);
    await expect(
      verifyEip712PaymentSignature({
        typedData: amountTampered,
        signature: amountSig,
        expectedPayer: signer.address,
        expectedTypedDataFingerprint: prepared.typedDataFingerprint,
      }),
    ).rejects.toMatchObject({ code: "TYPED_DATA_DRIFT" });

    const domainTampered = {
      ...prepared.typedData,
      domain: { ...prepared.typedData.domain, name: "FakeUSDC" },
    };
    await expect(
      verifyEip712PaymentSignature({
        typedData: domainTampered,
        signature: await signer.signTypedData(domainTampered),
        expectedPayer: signer.address,
        expectedTypedDataFingerprint: prepared.typedDataFingerprint,
      }),
    ).rejects.toMatchObject({ code: "TYPED_DATA_DRIFT" });

    await expect(
      verifyEip712PaymentSignature({
        typedData: prepared.typedData,
        signature: goodSig,
        expectedPayer: signer.address,
        expectedTypedDataFingerprint: prepared.typedDataFingerprint,
        nowSec: Number(n.message.validBefore) + 10,
      }),
    ).rejects.toMatchObject({ code: "EXPIRED" });

    await expect(
      verifyEip712PaymentSignature({
        typedData: prepared.typedData,
        signature: goodSig,
        expectedPayer: signer.address,
        expectedTypedDataFingerprint: prepared.typedDataFingerprint,
        consumedNonces: new Set([n.message.nonce.toLowerCase()]),
      }),
    ).rejects.toMatchObject({ code: "REPLAY_NONCE" });
  });
});

describe("D12.2-B C — Next server action boundary (not harness-only)", () => {
  it("runs offline fixture journey through real server actions", async () => {
    const result = await actionRunBrowserX402OfflineFixtureJourney({
      hireId: "hire-d122b-action",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.mode).toMatch(/D12\.(2B|3A1|3A2|3B1|3B2)_NEXT_SERVER_ACTIONS/);
    expect(result.labeledOffline).toBe(true);
    expect(result.liveVerified).toBe(false);
    expect(result.cryptoVerified).toBe(true);
    expect(result.paymentReady).toBe(false);
    expect(result.liveGateOpen).toBe(false);
    expect(result.realAuthorizeAvailable).toBe(false);
    expect(result.sessionPhase).toBe("SETTLED_FIXTURE");
  });

  it("prep→complete server actions use process-local continuation + crypto", async () => {
    const signer = createIsolatedTestSigner();
    const prep = await actionPrepareBrowserX402OfflineSigning({
      hireId: "hire-d122b-prep",
      payer: signer.address,
    });
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;
    expect(prep.cryptoPath).toBe(true);
    expect(prep.liveGateOpen).toBe(false);

    const signature = await signer.signTypedData(prep.typedData);
    const completed = await actionCompleteBrowserX402OfflineSigning({
      sessionId: prep.sessionId,
      signature,
    });
    expect(completed.ok).toBe(true);
    if (!completed.ok) return;
    expect(completed.cryptoVerified).toBe(true);
    expect(completed.livePayment).toBe(false);
  });

  it("rejects live query-string style overrides on server actions", async () => {
    const result = await actionRunBrowserX402OfflineFixtureJourney({
      liveGateOpen: true,
      paymentReady: true,
    });
    expect(result.ok).toBe(false);
  });

  it("keeps authorize unavailable via server probe", async () => {
    const avail = await actionAssessBrowserX402AuthorizeAvailability();
    expect(avail.canPromptWallet).toBe(false);
    expect(avail.paymentReady).toBe(false);
    expect(avail.liveGateOpen).toBe(false);
    expect(avail.code).toBe("GATE_CLOSED");
  });
});

describe("D12.2-B D — guarded live buyer compatibility without activation", () => {
  it("closed gate / invalid scope / missing approval / synthetic≠live", async () => {
    const readiness = assessGuardedLiveBrowserBuyerReadiness({
      gate: CLOSED_LIVE_EXECUTION_GATE,
      experimental: createInactiveJamboExperimentalPermission(),
    });
    expect(readiness.ready).toBe(false);
    expect(readiness.reasons).toEqual(
      expect.arrayContaining([
        "CLOSED_LIVE_EXECUTION_GATE",
        "EXPERIMENTAL_INACTIVE_OR_DENIED",
        "APPROVAL_MISSING",
      ]),
    );

    const adapter = createMockGuardedSignerAdapter({ pinned });
    await expect(
      attemptGuardedLiveBrowserBuyer({
        envelope,
        pinnedOffer: pinned,
        adapter,
        expectedPayer: adapter.address,
        gate: CLOSED_LIVE_EXECUTION_GATE,
        approvalFingerprint: null,
      }),
    ).rejects.toMatchObject({ code: "GATE_CLOSED" });

    const openGate = {
      open: true,
      reason: "test-only-never-product",
      optionBActive: false,
      realSigningAuthorized: true,
      livePaymentAuthorized: true,
    };
    const activeExp = createActiveJamboExperimentalPermission({
      humanApprovalRef: "d122b-test",
      approvalFingerprint: freshFp("live1"),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });

    await expect(
      attemptGuardedLiveBrowserBuyer({
        envelope,
        pinnedOffer: { ...pinned, network: "eip155:1" as typeof pinned.network },
        adapter,
        expectedPayer: adapter.address,
        gate: openGate,
        experimental: activeExp,
        approvalFingerprint: freshFp("live1"),
      }),
    ).rejects.toMatchObject({ code: "SCOPE_INVALID" });

    await expect(
      attemptGuardedLiveBrowserBuyer({
        envelope,
        pinnedOffer: pinned,
        adapter,
        expectedPayer: adapter.address,
        gate: openGate,
        experimental: activeExp,
        approvalFingerprint: freshFp("live2"),
        syntheticSignature: SYNTHETIC_EIP3009_SIGNATURE,
      }),
    ).rejects.toMatchObject({ code: "SYNTHETIC_NEQ_LIVE_TRANSPORT" });

    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
  });
});

describe("D12.2-B E — durable restart-safe one-shot", () => {
  it("restart cannot reopen consumed authorization (file-backed)", async () => {
    const ctx = tempPaths("durable");
    const signer = createIsolatedTestSigner();
    const fp = freshFp("durable1");

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: fp,
      ledger: ctx.ledger,
      sessionStore: ctx.store,
      durableAuthStore: ctx.durableAuth,
    });
    const sig = await signer.signTypedData(prepared.typedData);
    await completeBrowserX402Signing({
      sessionId: prepared.session.sessionId,
      signature: sig,
      sessionStore: ctx.store,
      durableAuthStore: ctx.durableAuth,
    });

    // Simulate process restart: new process-local session store + fresh ledger,
    // same durable consumption file (proves durable one-shot independent of ledger).
    const restartedStore = createProcessLocalBrowserSigningSessionStore();
    const restartedDurable = openDurableAuthConsumptionStore(ctx.durablePath);
    const freshLedgerPath = join(tmpdir(), `agenthire-d122b-restart-${Date.now()}`, "ledger.json");
    resetAttemptLedgerForTests(freshLedgerPath);
    const key = durableAuthConsumptionKey({
      approvalFingerprint: fp,
      quoteFingerprint: prepared.session.binding.quoteFingerprint,
      payer: signer.address,
      network: pinned.network,
      asset: pinned.asset,
      amountAtomic: pinned.amount,
      payTo: pinned.payTo,
    });
    expect(restartedDurable.isConsumed(key)).toBe(true);
    expect(restartedDurable.durableAcrossRestart).toBe(true);

    await expect(
      prepareBrowserX402Signing({
        envelope,
        pinnedOffer: pinned,
        payer: signer.address,
        approvalFingerprint: fp,
        ledger: openAttemptLedger(freshLedgerPath),
        sessionStore: restartedStore,
        durableAuthStore: restartedDurable,
      }),
    ).rejects.toThrow(/already consumed/i);
  });
});

describe("D12.2-B F — UI mode honesty (source)", () => {
  it("panel source distinguishes mock vs eip1193; authorize disabled", async () => {
    const panel = readFileSync(
      join(REPO, "components/BrowserWalletPaymentPanel.tsx"),
      "utf8",
    );
    const mock = readFileSync(
      join(REPO, "components/MockBrowserPaymentPanel.tsx"),
      "utf8",
    );
    expect(panel).toMatch(/data-wallet-source="eip1193"/);
    expect(mock).toMatch(/data-wallet-source="mock"/);
    expect(panel).toMatch(/browser-wallet-authorize/);
    expect(panel).toMatch(/Authorize payment/);
    expect(panel).toMatch(/confirm fresh terms first|unavailable/);
    expect(panel).toMatch(/browser-wallet-offline-harness/);
    expect(panel).toMatch(/architecture-a-live-ui-path-gated/);
    expect(panel).toMatch(/data-beyond-fixture="true"/);
    expect(panel).toMatch(/actionRunBrowserX402OfflineFixtureJourney/);
  });
});

describe("D12.2-B I — D12.3 Stage A/B readiness assessment only", () => {
  it("documents Stage A/B not executed; gate closed", () => {
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.optionBActive).toBe(false);
    // Stage A/B checklists only — no live prep executed here.
  });
});
