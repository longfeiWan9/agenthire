/**
 * QuickNode manual wallet payment — existing Base Sepolia x402 endpoint.
 * Isolated. No live network, no secrets, no second paid submission.
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
  G1_SERVICE_ENDPOINT,
} from "../src/payment/autonomous/eip3009-demo-session-constants.ts";
import { buildAuthorizedLiveHireEnvelope } from "../src/payment/autonomous/mvp-live-hire-quote.ts";
import { createIsolatedTestSigner } from "../src/payment/execution-prep/isolated-test-signer.ts";
import {
  completeQuickNodeWalletPayment,
  createQuickNodeManualSessionStore,
  prepareQuickNodeWalletPayment,
} from "../src/payment/manual/quicknode-wallet-payment.ts";
import { paymentAvailabilityForHireServiceKind } from "../src/ui/service-payment-availability.ts";

function dir(): string {
  return mkdtempSync(join(tmpdir(), "qn-manual-"));
}

describe("QuickNode manual payment on the existing endpoint", () => {
  it("offers manual payment without enabling Mainnet autonomous payment", () => {
    const qn = paymentAvailabilityForHireServiceKind("quicknode-block-number");
    expect(qn.manualPayment).toBe(true);
    expect(qn.autonomousPayment).toBe(true);
    expect(
      paymentAvailabilityForHireServiceKind("json-validation").autonomousPayment,
    ).toBe(false);
  });

  it("prepares typed data pinned to the existing seller and refuses a second submission", async () => {
    const ledgerDir = dir();
    const store = createQuickNodeManualSessionStore();
    const signer = createIsolatedTestSigner();
    let posts = 0;
    const fetchImpl: typeof fetch = async (_url, init) => {
      const headers = new Headers(init?.headers);
      if (headers.get("PAYMENT-SIGNATURE")) posts += 1;
      return new Response(JSON.stringify({ result: "0x10" }), { status: 200 });
    };

    const prepared = await prepareQuickNodeWalletPayment({
      hireId: "hire-qn-block",
      payer: signer.address,
      method: "eth_blockNumber",
      ledgerDir,
      submitLive: true,
      envelope: buildAuthorizedLiveHireEnvelope(),
      fetchImpl,
      sessionStore: store,
    });
    expect(prepared.terms.endpoint).toBe(G1_SERVICE_ENDPOINT);
    expect(prepared.terms.payTo).toBe(G1_APPROVED_RECIPIENT);
    expect(prepared.terms.token).toBe(G1_BASE_SEPOLIA_USDC);
    expect(prepared.terms.amountAtomic).toBe("1000");
    expect(prepared.terms.network).toBe("eip155:84532");
    expect(prepared.typedData.primaryType).toBe("TransferWithAuthorization");
    expect(String(prepared.typedData.message.to).toLowerCase()).toBe(
      G1_APPROVED_RECIPIENT.toLowerCase(),
    );
    expect(String(prepared.typedData.message.value)).toBe("1000");
    expect(Number(prepared.typedData.domain.chainId)).toBe(84532);

    const signature = await signer.signTypedData(prepared.typedData);
    const done = await completeQuickNodeWalletPayment({
      hireId: "hire-qn-block",
      sessionId: prepared.sessionId,
      payer: signer.address,
      signature,
      ledgerDir,
      submitLive: true,
      fetchImpl,
      sessionStore: store,
    });
    expect(done.paid).toBe(true);
    expect(done.httpStatus).toBe(200);
    expect(posts).toBe(1);

    await expect(
      completeQuickNodeWalletPayment({
        hireId: "hire-qn-block",
        sessionId: prepared.sessionId,
        payer: signer.address,
        signature,
        ledgerDir,
        submitLive: true,
        fetchImpl,
        sessionStore: store,
      }),
    ).rejects.toThrow(/one_attempt_already_used/);
    expect(posts).toBe(1);

    await expect(
      prepareQuickNodeWalletPayment({
        hireId: "hire-qn-block",
        payer: signer.address,
        method: "eth_blockNumber",
        ledgerDir,
        submitLive: true,
        envelope: buildAuthorizedLiveHireEnvelope(),
        fetchImpl,
        sessionStore: store,
      }),
    ).rejects.toThrow(/one_attempt_already_used/);
    expect(posts).toBe(1);
  });

  it("does not submit when live payment is off, and refuses a mismatched quote", async () => {
    const ledgerDir = dir();
    const store = createQuickNodeManualSessionStore();
    const signer = createIsolatedTestSigner();
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      throw new Error("network_must_not_be_called");
    };
    const prepared = await prepareQuickNodeWalletPayment({
      hireId: "hire-qn-offline",
      payer: signer.address,
      method: "eth_blockNumber",
      ledgerDir,
      submitLive: false,
      fetchImpl,
      sessionStore: store,
    });
    const signature = await signer.signTypedData(prepared.typedData);
    const done = await completeQuickNodeWalletPayment({
      hireId: "hire-qn-offline",
      sessionId: prepared.sessionId,
      payer: signer.address,
      signature,
      ledgerDir,
      submitLive: false,
      fetchImpl,
      sessionStore: store,
    });
    expect(done.paid).toBe(false);
    expect(done.submitted).toBe(true);
    expect(calls).toBe(0);

    await expect(
      prepareQuickNodeWalletPayment({
        hireId: "hire-qn-bad-amount",
        payer: signer.address,
        method: "eth_blockNumber",
        ledgerDir,
        submitLive: false,
        envelope: buildAuthorizedLiveHireEnvelope({ amountAtomic: "2000" }),
        fetchImpl,
        sessionStore: store,
      }),
    ).rejects.toThrow(/quote_|no_single|mismatch|no_matching_authorized_offer/);

    await expect(
      prepareQuickNodeWalletPayment({
        hireId: "hire-qn-bad-method",
        payer: signer.address,
        method: "eth_getBalance",
        ledgerDir,
        submitLive: false,
        fetchImpl,
        sessionStore: store,
      }),
    ).rejects.toThrow(/unsupported_method/);
    expect(calls).toBe(0);
  });
});
