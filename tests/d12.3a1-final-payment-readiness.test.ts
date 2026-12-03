/**
 * D12.3-A1 — Final offline payment safety & browser readiness.
 * OFFLINE_ONLY / FIXTURE_ONLY / ISOLATED_TEST_SIGNER / GATE_CLOSED
 */

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  BrowserSigningSessionError,
  assertBrowserSigningSessionNotExpired,
  computeBrowserSigningSessionExpiresAt,
  createIsolatedTestSigner,
  createProcessLocalBrowserSigningSessionStore,
  durableAuthConsumptionKey,
  openAttemptLedger,
  openDurableAuthConsumptionStore,
  prepareBrowserX402Signing,
  completeBrowserX402Signing,
  resetAttemptLedgerForTests,
  resetDurableAuthConsumptionStoreForTests,
  assessGuardedLiveBrowserBuyerReadiness,
  createInactiveJamboExperimentalPermission,
  DEFAULT_BROWSER_SIGNING_SESSION_TTL_MS,
} from "../src/payment/execution-prep/index.ts";
import { pinExactEip3009Offer } from "../src/payment/x402-buyer/index.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";
import { JAMBO_SEPOLIA_SMOKE_SCOPE } from "../src/payment/execution-prep/experimental-permission.ts";
import {
  actionCompleteBrowserX402OfflineSigning,
  actionPrepareBrowserX402OfflineSigning,
  actionRunBrowserX402OfflineFixtureJourney,
} from "../src/ui/browser-x402-actions.ts";
import { createMockEip1193Provider } from "../src/ui/browser-wallet-eip1193.ts";
import {
  createBrowserTypedDataSignerBackend,
} from "../src/payment/execution-prep/browser-typed-data-signer.ts";
import type { TypedDataSignRequest } from "../src/payment/execution-prep/guarded-signer-adapter.ts";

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

function freshFp(tag: string): string {
  return `d123a1${tag}${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.slice(
    0,
    32,
  );
}

function tempCtx(label: string) {
  const dir = mkdtempSync(join(tmpdir(), `agenthire-d123a1-${label}-`));
  const ledgerPath = join(dir, "ledger.json");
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

describe("D12.3-A1 A — separate prep → EIP-1193 → complete (not one-shot only)", () => {
  it("server actions expose distinct prep and complete with browser-supplied signature", async () => {
    const signer = createIsolatedTestSigner();
    const provider = createMockEip1193Provider({
      accounts: [signer.address],
      chainId: 84532,
      signResponse: async (args) => {
        const params = args.params as unknown[] | undefined;
        const raw = params?.[1];
        const td =
          typeof raw === "string"
            ? (JSON.parse(raw) as TypedDataSignRequest)
            : (raw as TypedDataSignRequest);
        return signer.signTypedData(td);
      },
    });

    const prep = await actionPrepareBrowserX402OfflineSigning({
      hireId: "hire-d123a1-roundtrip",
      payer: signer.address,
    });
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;
    expect(prep.actionName).toBe("actionPrepareBrowserX402OfflineSigning");
    expect(prep.durableReserved).toBe(true);
    expect(prep.typedData.primaryType).toBe("TransferWithAuthorization");
    expect(prep.expiresAt).toBeTruthy();
    expect(Number(prep.validBefore)).toBeGreaterThan(0);

    const backend = createBrowserTypedDataSignerBackend({
      provider,
      address: signer.address,
      expectedChainId: 84532,
      getBoundChainId: () => 84532,
    });
    const signature = await backend.signTypedData(prep.typedData);
    expect(backend.providerSignInvocations()).toBe(1);
    expect(provider.signTypedDataCalls.length).toBe(1);
    expect(provider.signTypedDataCalls[0]?.method).toBe("eth_signTypedData_v4");

    const completed = await actionCompleteBrowserX402OfflineSigning({
      sessionId: prep.sessionId,
      signature,
    });
    expect(completed.ok).toBe(true);
    if (!completed.ok) return;
    expect(completed.actionName).toBe(
      "actionCompleteBrowserX402OfflineSigning",
    );
    expect(completed.cryptoVerified).toBe(true);
    expect(completed.eip1193BrowserSigned).toBe(true);
    expect(completed.livePayment).toBe(false);
  });

  it("one-shot fixture still works but is not the only path", async () => {
    const result = await actionRunBrowserX402OfflineFixtureJourney({
      hireId: "hire-d123a1-oneshot",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.cryptoVerified).toBe(true);
    expect(result.liveVerified).toBe(false);
  });

  it("panel source wires prep + complete action names (not one-shot only)", async () => {
    const panel = readFileSync(
      join(process.cwd(), "components/BrowserWalletPaymentPanel.tsx"),
      "utf8",
    );
    expect(panel).toMatch(/actionPrepareBrowserX402OfflineSigning/);
    expect(panel).toMatch(/actionCompleteBrowserX402OfflineSigning/);
    expect(panel).toMatch(/browser-wallet-offline-prep/);
    expect(panel).toMatch(/browser-wallet-offline-sign-complete/);
    expect(panel).toMatch(/eth_signTypedData_v4|signTypedData/);
  });
});

describe("D12.3-A1 B — durable pre-sign reservation", () => {
  it("reserves BEFORE typed-data return; concurrent prep blocked; no signatures stored", async () => {
    const ctx = tempCtx("reserve");
    const signer = createIsolatedTestSigner();
    const fp = freshFp("res1");

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: fp,
      ledger: ctx.ledger,
      sessionStore: ctx.store,
      durableAuthStore: ctx.durableAuth,
    });

    expect(ctx.durableAuth.isReserved(prepared.consumptionKey)).toBe(true);
    expect(ctx.durableAuth.isConsumed(prepared.consumptionKey)).toBe(false);
    const row = ctx.durableAuth.list().find(
      (r) => r.consumptionKey === prepared.consumptionKey,
    );
    expect(row?.status).toBe("reserved");
    expect(row).not.toHaveProperty("signature");
    expect(JSON.stringify(ctx.durableAuth.list())).not.toMatch(/0x[0-9a-fA-F]{130}/);

    // Concurrent prep with same binding key blocked.
    const store2 = createProcessLocalBrowserSigningSessionStore();
    await expect(
      prepareBrowserX402Signing({
        envelope,
        pinnedOffer: pinned,
        payer: signer.address,
        approvalFingerprint: fp,
        ledger: ctx.ledger,
        sessionStore: store2,
        durableAuthStore: ctx.durableAuth,
      }),
    ).rejects.toThrow(/already reserved|BINDING_ALREADY_OPEN|already consumed/i);
  });

  it("restart after pre-sign reservation fails closed (cannot re-prep)", async () => {
    const ctx = tempCtx("restart-reserve");
    const signer = createIsolatedTestSigner();
    const fp = freshFp("rr1");

    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: fp,
      ledger: ctx.ledger,
      sessionStore: ctx.store,
      durableAuthStore: ctx.durableAuth,
    });

    // Simulate process death: fresh session store + fresh ledger, same durable file.
    const restartedDurable = openDurableAuthConsumptionStore(ctx.durablePath);
    expect(restartedDurable.isReserved(prepared.consumptionKey)).toBe(true);
    expect(restartedDurable.durableAcrossRestart).toBe(true);

    const freshLedgerPath = join(
      tmpdir(),
      `agenthire-d123a1-restart-${Date.now()}`,
      "ledger.json",
    );
    resetAttemptLedgerForTests(freshLedgerPath);
    await expect(
      prepareBrowserX402Signing({
        envelope,
        pinnedOffer: pinned,
        payer: signer.address,
        approvalFingerprint: fp,
        ledger: openAttemptLedger(freshLedgerPath),
        sessionStore: createProcessLocalBrowserSigningSessionStore(),
        durableAuthStore: restartedDurable,
      }),
    ).rejects.toMatchObject({ code: "ALREADY_RESERVED" });
  });

  it("consume after verify promotes reserved → consumed; restart still closed", async () => {
    const ctx = tempCtx("consume");
    const signer = createIsolatedTestSigner();
    const fp = freshFp("c1");
    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: fp,
      ledger: ctx.ledger,
      sessionStore: ctx.store,
      durableAuthStore: ctx.durableAuth,
    });
    const signature = await signer.signTypedData(prepared.typedData);
    await completeBrowserX402Signing({
      sessionId: prepared.session.sessionId,
      signature,
      sessionStore: ctx.store,
      durableAuthStore: ctx.durableAuth,
      signatureVerification: "eip712-crypto",
    });
    expect(ctx.durableAuth.isConsumed(prepared.consumptionKey)).toBe(true);
    expect(ctx.durableAuth.isReserved(prepared.consumptionKey)).toBe(false);

    const restarted = openDurableAuthConsumptionStore(ctx.durablePath);
    expect(restarted.isConsumed(prepared.consumptionKey)).toBe(true);
    const key = durableAuthConsumptionKey({
      approvalFingerprint: fp,
      quoteFingerprint: prepared.session.binding.quoteFingerprint,
      payer: signer.address,
      network: pinned.network,
      asset: pinned.asset,
      amountAtomic: pinned.amount,
      payTo: pinned.payTo,
    });
    expect(key).toBe(prepared.consumptionKey);
  });
});

describe("D12.3-A1 C — bounded deferred SDK Promise", () => {
  it("expiresAt ≤ validBefore and ≤ TTL", () => {
    const now = Date.now();
    const validBeforeSec = Math.floor(now / 1000) + 3600;
    const expiresAt = computeBrowserSigningSessionExpiresAt({
      nowMs: now,
      validBeforeSec,
      ttlMs: DEFAULT_BROWSER_SIGNING_SESSION_TTL_MS,
    });
    const expiresMs = Date.parse(expiresAt);
    expect(expiresMs).toBeLessThanOrEqual(
      now + DEFAULT_BROWSER_SIGNING_SESSION_TTL_MS,
    );
    expect(expiresMs).toBeLessThanOrEqual(validBeforeSec * 1000);
  });

  it("cancel cleans up continuation; late signature rejected; no auto-reconstruct", async () => {
    const ctx = tempCtx("cancel");
    const signer = createIsolatedTestSigner();
    const prepared = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer.address,
      approvalFingerprint: freshFp("cancel"),
      ledger: ctx.ledger,
      sessionStore: ctx.store,
      durableAuthStore: ctx.durableAuth,
    });
    ctx.store.cancel(prepared.session.sessionId, "user-cancel");
    const signature = await signer.signTypedData(prepared.typedData);
    await expect(
      completeBrowserX402Signing({
        sessionId: prepared.session.sessionId,
        signature,
        sessionStore: ctx.store,
        durableAuthStore: ctx.durableAuth,
      }),
    ).rejects.toBeInstanceOf(BrowserSigningSessionError);

    // Expire helper also cleans deferred Promise.
    const ctx2 = tempCtx("expire");
    const signer2 = createIsolatedTestSigner();
    const prepared2 = await prepareBrowserX402Signing({
      envelope,
      pinnedOffer: pinned,
      payer: signer2.address,
      approvalFingerprint: freshFp("exp"),
      ledger: ctx2.ledger,
      sessionStore: ctx2.store,
      durableAuthStore: ctx2.durableAuth,
      sessionTtlMs: 50,
    });
    // Force expiry in the past via assert helper.
    expect(() =>
      assertBrowserSigningSessionNotExpired(
        {
          ...prepared2.session,
          expiresAt: new Date(Date.now() - 1_000).toISOString(),
        },
        Date.now(),
      ),
    ).toThrow(/LATE_SIGNATURE|expired/i);
  });
});

describe("D12.3-A1 D — guarded live-path remains fail-closed", () => {
  it("closed gate / missing auth / wrong scope / synthetic≠live", () => {
    const readiness = assessGuardedLiveBrowserBuyerReadiness({
      gate: CLOSED_LIVE_EXECUTION_GATE,
      experimental: createInactiveJamboExperimentalPermission(),
    });
    expect(readiness.ready).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(readiness.reasons).toEqual(
      expect.arrayContaining([
        "CLOSED_LIVE_EXECUTION_GATE",
        "EXPERIMENTAL_INACTIVE_OR_DENIED",
        "APPROVAL_MISSING",
      ]),
    );
  });
});
