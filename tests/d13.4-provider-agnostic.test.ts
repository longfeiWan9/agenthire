/**
 * D13.4 — Provider-agnostic payment path (offline / fixture only).
 * NO_LIVE_QUOTE / NO_REAL_WALLET_SIGN / NO_PAID_EXTERNAL_REQUEST
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";
import {
  assertExperimentScope,
  createAgent402MainnetExperimentScope,
  createJamboSepoliaExperimentScope,
  createPgaMainnetExperimentScope,
  ExperimentScopeError,
} from "../src/payment/execution-prep/experiment-scope.ts";
import {
  CompatibleOfferSelectError,
  selectCompatibleOfferForScope,
  scanAcceptForCompatibility,
} from "../src/payment/execution-prep/select-compatible-offer.ts";
import {
  classifyLayeredExecution,
  dispatchServiceResponse,
} from "../src/payment/execution-prep/service-response-dispatch.ts";
import {
  ExperimentDurableLimitError,
  markUnsignedConsumedDespiteError,
  readExperimentDurableLimits,
  reserveSigningRequest,
  reserveUnsignedChallenge,
} from "../src/payment/execution-prep/experiment-durable-limits.ts";
import { runProviderAgnosticOfflineJourney } from "../src/payment/execution-prep/provider-agnostic-offline-journey.ts";
import { pinExactEip3009Offer } from "../src/payment/x402-buyer/offer-pin.ts";
import { JSON_VALIDATION_ADAPTER_ID } from "../src/adapters/agent402-json-validation.ts";

const agent402Fixture = JSON.parse(
  readFileSync(
    join(process.cwd(), "tests/fixtures/d134/agent402-multi-accept.json"),
    "utf8",
  ),
) as { envelope: PaymentRequiredEnvelope };

const pgaFixture = JSON.parse(
  readFileSync(
    join(process.cwd(), "tests/fixtures/d134/pga-wallet-facts-challenge.json"),
    "utf8",
  ),
) as { envelope: PaymentRequiredEnvelope };

const jamboEnvelope = JSON.parse(
  readFileSync(
    join(
      process.cwd(),
      "docs/day9/evidence/d92a/d92a-jambo-unpaid-challenge.payment-required.decoded.json",
    ),
    "utf8",
  ),
) as PaymentRequiredEnvelope;

describe("D13.4 multi-offer selection (Agent402 fixture)", () => {
  it("selects standard USD Coin/2 Base USDC exact — ignores GatewayWalletBatched and non-EVM", () => {
    const scope = createAgent402MainnetExperimentScope();
    const selected = selectCompatibleOfferForScope({
      envelope: agent402Fixture.envelope,
      scope,
    });
    expect(selected.pinned.amount).toBe("1000");
    expect(selected.pinned.extra.name).toBe("USD Coin");
    expect(selected.pinned.extra.version).toBe("2");
    expect(selected.pinned.wirePayTo).toBe(
      "0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0",
    );
    expect(selected.pinned.wireAsset).toBe(
      "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    );
    expect(selected.compatibleCount).toBeGreaterThanOrEqual(1);
    const ignoredGateway = selected.scanNotes.some(
      (n) =>
        n.disposition === "ignored" &&
        /GatewayWalletBatched|token domain/i.test(n.reason),
    );
    expect(ignoredGateway).toBe(true);
    const ignoredNonEvm = selected.scanNotes.some(
      (n) =>
        n.disposition === "ignored" &&
        (/outside buyer scope|not 20-byte EVM/i.test(n.reason)),
    );
    expect(ignoredNonEvm).toBe(true);
  });

  it("does not crash on Solana/non-EVM asset strings during scan", () => {
    const note = scanAcceptForCompatibility(
      {
        scheme: "exact",
        network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
        amount: "1000",
        asset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        payTo: "SomeSolanaAddressNotEvm",
        maxTimeoutSeconds: 300,
        extra: { name: "USDC", version: "2" },
      },
      99,
      {
        network: "eip155:8453",
        eip712Name: "USD Coin",
        eip712Version: "2",
        maxAmountAtomic: "1000",
      },
    );
    expect(note.disposition).toBe("ignored");
  });

  it("rejects reordered envelope still selecting same identity", () => {
    const scope = createAgent402MainnetExperimentScope();
    const accepts = [...agent402Fixture.envelope.accepts].reverse();
    const selected = selectCompatibleOfferForScope({
      envelope: { ...agent402Fixture.envelope, accepts },
      scope,
    });
    expect(selected.pinned.wirePayTo).toBe(
      "0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0",
    );
    expect(selected.pinned.amount).toBe("1000");
  });

  it("fails closed when recipient changes vs scope", () => {
    const scope = createAgent402MainnetExperimentScope();
    const mutated = {
      ...agent402Fixture.envelope,
      accepts: agent402Fixture.envelope.accepts.map((a) =>
        a.network === "eip155:8453" &&
        (a.extra as { name?: string })?.name === "USD Coin"
          ? { ...a, payTo: "0x1111111111111111111111111111111111111111" }
          : a,
      ),
    };
    expect(() =>
      selectCompatibleOfferForScope({ envelope: mutated, scope }),
    ).toThrow(CompatibleOfferSelectError);
  });

  it("fails closed when amount changes", () => {
    const scope = createAgent402MainnetExperimentScope();
    const mutated = {
      ...agent402Fixture.envelope,
      accepts: agent402Fixture.envelope.accepts.map((a) =>
        a.network === "eip155:8453" &&
        (a.extra as { name?: string })?.name === "USD Coin"
          ? { ...a, amount: "9999" }
          : a,
      ),
    };
    expect(() =>
      selectCompatibleOfferForScope({ envelope: mutated, scope }),
    ).toThrow(/no Base USDC|NO_COMPATIBLE/i);
  });
});

describe("D13.4 experiment scope assertions", () => {
  it("Jambo scope still asserts against Jambo pin", () => {
    const scope = createJamboSepoliaExperimentScope();
    const pinned = pinExactEip3009Offer({
      offer: jamboEnvelope.accepts[0]!,
      resourceUrl: scope.endpointUrl,
    });
    expect(() =>
      assertExperimentScope(pinned, scope, scope.endpointUrl, scope.method),
    ).not.toThrow();
  });

  it("rejects Agent402 pin against Jambo scope", () => {
    const jambo = createJamboSepoliaExperimentScope();
    const agent = createAgent402MainnetExperimentScope();
    const pinned = selectCompatibleOfferForScope({
      envelope: agent402Fixture.envelope,
      scope: agent,
    }).pinned;
    expect(() =>
      assertExperimentScope(pinned, jambo, jambo.endpointUrl, jambo.method),
    ).toThrow(ExperimentScopeError);
  });

  it("PGA scope selects single Base USDC offer", () => {
    const scope = createPgaMainnetExperimentScope();
    const selected = selectCompatibleOfferForScope({
      envelope: pgaFixture.envelope,
      scope,
    });
    expect(selected.pinned.amount).toBe("7000");
    expect(selected.pinned.maxTimeoutSeconds).toBe(120);
  });
});

describe("D13.4 service response dispatch", () => {
  it("Agent402 valid=false is business-negative not payment failure", () => {
    const result = dispatchServiceResponse({
      adapterId: JSON_VALIDATION_ADAPTER_ID,
      httpStatus: 200,
      body: { valid: false, errors: [{ message: "type" }] },
    });
    expect(result.kind).toBe("service_business_negative");
    if (result.kind === "service_business_negative") {
      expect(result.paymentFailure).toBe(false);
    }
  });

  it("layered classification separates service success without settlement", () => {
    const layered = classifyLayeredExecution({
      authorizationOk: true,
      paidHttpStatus: 200,
      adapterId: JSON_VALIDATION_ADAPTER_ID,
      serviceBody: { valid: true, errors: [] },
      settlementVerified: null,
      txHash: null,
      providerClaimedSettlement: false,
    });
    expect(layered.service.kind).toBe("service_ok");
    expect(layered.settlementClass).toBe(
      "service_success_without_verified_settlement",
    );
  });
});

describe("D13.4 durable experiment limits", () => {
  it("second unsigned reserve fails; persist-error still consumes slot", () => {
    const dir = mkdtempSync(join(tmpdir(), "d134-limits-"));
    const scope = createAgent402MainnetExperimentScope();
    reserveUnsignedChallenge({ evidenceDir: dir, scope });
    expect(() =>
      reserveUnsignedChallenge({ evidenceDir: dir, scope }),
    ).toThrow(ExperimentDurableLimitError);
    const dir2 = mkdtempSync(join(tmpdir(), "d134-limits-err-"));
    markUnsignedConsumedDespiteError({
      evidenceDir: dir2,
      scope,
      error: "local evidence persist failed",
    });
    const counters = readExperimentDurableLimits(dir2, scope.experimentId);
    expect(counters.unsignedChallenges).toBe(1);
    expect(() =>
      reserveUnsignedChallenge({ evidenceDir: dir2, scope }),
    ).toThrow(/unsigned challenge already used/i);
  });

  it("second signing reserve fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "d134-sign-"));
    const scope = createAgent402MainnetExperimentScope();
    reserveSigningRequest({ evidenceDir: dir, scope });
    expect(() =>
      reserveSigningRequest({ evidenceDir: dir, scope }),
    ).toThrow(/signing request already issued/i);
  });
});

describe("D13.4 offline provider-agnostic journeys", () => {
  it("Agent402 offline journey encodes PAYMENT-SIGNATURE (labeled offline)", async () => {
    const result = await runProviderAgnosticOfflineJourney({
      label: "agent402",
      envelope: agent402Fixture.envelope,
      serviceBody: { valid: true, errors: [] },
      paidHttpStatus: 200,
      settlementFixture: {
        network: "eip155:8453",
        txHash:
          "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        status: "success",
        transfer: {
          asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
          from: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
          to: "0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0",
          amountAtomic: "1000",
        },
      },
    });
    expect(result.offline).toBe(true);
    expect(result.mode).toMatch(/OFFLINE/);
    expect(result.steps.paymentHeaderEncoded).toBe(true);
    expect(result.steps.cryptoVerified).toBe(true);
    // Settlement fixture payer may not match disposable key — journey still proves header path
    expect(result.steps.typedDataPrepared).toBe(true);
  }, 30_000);

  it("PGA offline journey selects GET scope offer", async () => {
    const result = await runProviderAgnosticOfflineJourney({
      label: "pga",
      envelope: pgaFixture.envelope,
      serviceBody: {
        address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
        chain: "base",
        chain_id: 8453,
        type: "EOA",
        first_transaction: null,
        transaction_count: 0,
        balances: { eth: 0, usdc: 0 },
        top_tokens: [],
        contracts_created: null,
        sources: [],
        generated_at: new Date().toISOString(),
        disclaimer: "test",
      },
      paidHttpStatus: 200,
    });
    expect(result.steps.selectedOffer).toMatchObject({ amount: "7000" });
    expect(result.steps.paymentHeaderEncoded).toBe(true);
  }, 30_000);

  it("Jambo Sepolia offline journey still works", async () => {
    const result = await runProviderAgnosticOfflineJourney({
      label: "jambo",
      envelope: jamboEnvelope,
      serviceBody: { ok: true, demo: true },
      paidHttpStatus: 200,
    });
    expect(result.steps.scopeBound).toMatchObject({
      network: "eip155:84532",
    });
    expect(result.steps.paymentHeaderEncoded).toBe(true);
  }, 30_000);
});
