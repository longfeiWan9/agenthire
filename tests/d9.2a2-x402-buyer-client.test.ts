/**
 * D9.2-A2 — Offline generic x402 buyer client regressions.
 * MOCK_SIGNER / MOCK_TRANSPORT / NO_REAL_SIGNING / NO_LIVE_PAYMENT / NO_NETWORK.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  APPROVED_MAINNET_USDC,
  APPROVED_SEPOLIA_TEST_USDC,
} from "../src/x402/challenge-types.ts";
import { evaluateOfferPolicy } from "../src/x402/offer-policy.ts";
import { parseHttp402Challenge } from "../src/x402/challenge-parser.ts";
import {
  assertSchemeInBuyerScope,
  buildPinnedPaymentRequired,
  classifyAfterMockPaidSubmit,
  classifyBuyerOutcome,
  createGuardedMockSigner,
  createMockPaymentTransport,
  createPinnedPaymentRequirementsSelector,
  denyRealFetch,
  evaluateOfflineMockPrepPermission,
  findPinnedAcceptIndex,
  mergeGate,
  MOCK_SIGNER_ADDRESS,
  parsePaymentResponseHeader,
  pinExactEip3009Offer,
  prepareMockPaymentPayload,
  SYNTHETIC_EIP3009_SIGNATURE,
  unpaidMockFetch,
  type PaymentRequiredEnvelope,
  type PinnedPaymentOffer,
} from "../src/payment/x402-buyer/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const evidenceRoot = join(here, "..", "docs", "day9", "evidence");

function loadJson(rel: string): unknown {
  return JSON.parse(readFileSync(join(evidenceRoot, rel), "utf8"));
}

function loadPaymentRequiredFromHeaders(rel: string): PaymentRequiredEnvelope {
  const text = readFileSync(join(evidenceRoot, rel), "utf8");
  const match = text.match(/PAYMENT-REQUIRED:\s*(\S+)/i);
  expect(match).toBeTruthy();
  const b64 = match![1]!;
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const json = Buffer.from(b64.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64").toString(
    "utf8",
  );
  return JSON.parse(json) as PaymentRequiredEnvelope;
}

const JAMBO_ENVELOPE = loadJson(
  "d92a/d92a-jambo-unpaid-challenge.payment-required.decoded.json",
) as PaymentRequiredEnvelope;

const AGENTKOIN_ENVELOPE = loadJson(
  "d92a/d92a-agentkoin-unpaid-challenge.payment-required.decoded.json",
) as PaymentRequiredEnvelope;

const AGENT402_ENVELOPE = loadPaymentRequiredFromHeaders(
  "d91-agent402-hash-unpaid.headers.txt",
);

const PGA_ENVELOPE = loadPaymentRequiredFromHeaders(
  "d91b/d91b-probe-pga-wallet-facts.headers.txt",
);

function pinFromEnvelope(
  envelope: PaymentRequiredEnvelope,
  predicate: (a: Record<string, unknown>) => boolean,
): PinnedPaymentOffer {
  const hit = envelope.accepts.find(predicate);
  expect(hit).toBeTruthy();
  const resourceUrl =
    typeof envelope.resource?.url === "string" ? envelope.resource.url : null;
  return pinExactEip3009Offer({ offer: hit!, resourceUrl });
}

const jamboPin = pinFromEnvelope(JAMBO_ENVELOPE, (a) => a.scheme === "exact");
const agentKoinExactPin = pinFromEnvelope(
  AGENTKOIN_ENVELOPE,
  (a) => a.scheme === "exact",
);
const agent402Pin = pinFromEnvelope(
  AGENT402_ENVELOPE,
  (a) => a.scheme === "exact" && a.network === "eip155:8453",
);
const pgaPin = pinFromEnvelope(PGA_ENVELOPE, (a) => a.scheme === "exact");

const armedGate = mergeGate({
  mockPathArmed: true,
  sdkInstalled: true,
  structurallyCompatible: true,
  policyPass: false,
});

describe("D9.2-A2 fixture pins (existing evidence, no live probes)", () => {
  it("pins Jambo 368 Sepolia exact/EIP-3009 (sdk-default transfer)", () => {
    expect(jamboPin.network).toBe("eip155:84532");
    expect(jamboPin.asset).toBe(APPROVED_SEPOLIA_TEST_USDC);
    expect(jamboPin.amount).toBe("1000");
    expect(jamboPin.eip3009TransferMode.kind).toBe("sdkDefaultAbsent");
  });

  it("pins AgentKoin 10494 exact with explicit eip3009; rejects escrow sister offer", () => {
    expect(agentKoinExactPin.eip3009TransferMode.kind).toBe("explicit");
    expect(agentKoinExactPin.amount).toBe("10000");
    const escrow = AGENTKOIN_ENVELOPE.accepts.find(
      (a) => a.scheme === "agentcoin-escrow",
    );
    expect(escrow).toBeTruthy();
    expect(() => pinExactEip3009Offer({ offer: escrow! })).toThrow(/scheme/);
    expect(() => assertSchemeInBuyerScope("agentcoin-escrow")).toThrow(
      /out of D9.2-A2 scope/,
    );
  });

  it("pins Agent402 94639 Base Mainnet USDC exact offer among multi-network accepts", () => {
    expect(agent402Pin.network).toBe("eip155:8453");
    expect(agent402Pin.asset).toBe(APPROVED_MAINNET_USDC);
    expect(agent402Pin.amount).toBe("1000");
    const rejectedNet = AGENT402_ENVELOPE.accepts.find(
      (a) => a.network === "eip155:137",
    );
    expect(rejectedNet).toBeTruthy();
    expect(() => pinExactEip3009Offer({ offer: rejectedNet! })).toThrow(
      /network/,
    );
  });

  it("pins PGA 97015 Base Mainnet exact offer", () => {
    expect(pgaPin.network).toBe("eip155:8453");
    expect(pgaPin.amount).toBe("7000");
    expect(pgaPin.asset).toBe(APPROVED_MAINNET_USDC);
  });
});

describe("D9.2-A2 authorization gates", () => {
  it("denies offline prep when mock path is not armed", () => {
    const decision = evaluateOfflineMockPrepPermission(
      mergeGate({
        structurallyCompatible: true,
        policyPass: true,
        preflightReadyForAuthorizationReview: true,
        cliInvoked: true,
        testnetFundsPresent: true,
        sdkInstalled: true,
        mockPathArmed: false,
      }),
    );
    expect(decision.allowed).toBe(false);
  });

  it("allows offline mock prep only when armed — still livePayment false", () => {
    const decision = evaluateOfflineMockPrepPermission(armedGate);
    expect(decision.allowed).toBe(true);
    if (decision.allowed) {
      expect(decision.livePayment).toBe(false);
      expect(decision.settlementEligible).toBe(false);
    }
  });
});

describe("D9.2-A2 guarded mock signer", () => {
  it("REJECT_ALL fails closed", async () => {
    const signer = createGuardedMockSigner({ mode: "REJECT_ALL" });
    await expect(
      signer.signTypedData({
        domain: {},
        types: {},
        primaryType: "TransferWithAuthorization",
        message: {},
      }),
    ).rejects.toThrow(/REJECT_ALL/);
  });

  it("OFFLINE_SYNTHETIC_ONLY returns synthetic non-settlement signature", async () => {
    const signer = createGuardedMockSigner({ mode: "OFFLINE_SYNTHETIC_ONLY" });
    const sig = await signer.signTypedData({
      domain: { chainId: 84532 },
      types: {},
      primaryType: "TransferWithAuthorization",
      message: { to: jamboPin.payTo },
    });
    expect(sig).toBe(SYNTHETIC_EIP3009_SIGNATURE);
    expect(signer.settlementEligible).toBe(false);
    expect(signer.address).toBe(MOCK_SIGNER_ADDRESS);
  });
});

describe("D9.2-A2 offer pinning vs SDK selection", () => {
  it("buildPinnedPaymentRequired collapses accepts to the approved offer only", () => {
    const single = buildPinnedPaymentRequired(AGENTKOIN_ENVELOPE, agentKoinExactPin);
    expect(single.accepts).toHaveLength(1);
    expect(single.accepts[0]!.scheme).toBe("exact");
    expect(String(single.accepts[0]!.amount)).toBe("10000");
  });

  it("pinned selector rejects alternate amount/payTo", () => {
    const selector = createPinnedPaymentRequirementsSelector(jamboPin);
    expect(() =>
      selector(2, [
        {
          ...jamboPin,
          amount: "999999",
        },
      ]),
    ).toThrow(/mismatch|amount/);
  });

  it("findPinnedAcceptIndex fails when offer absent", () => {
    expect(() =>
      findPinnedAcceptIndex(JAMBO_ENVELOPE, {
        ...jamboPin,
        amount: "42",
      }),
    ).toThrow(/not present/);
  });
});

describe("D9.2-A2 offline SDK prepareMockPaymentPayload", () => {
  it("prepares Jambo mock payload via ExactEvmScheme (sdk-default eip3009)", async () => {
    const prepared = await prepareMockPaymentPayload({
      envelope: JAMBO_ENVELOPE,
      pinnedOffer: jamboPin,
      gate: armedGate,
    });
    expect(prepared.livePayment).toBe(false);
    expect(prepared.settlementEligible).toBe(false);
    expect(prepared.payload.synthetic).toBe(true);
    expect(prepared.payload.payload.signature).toBe(SYNTHETIC_EIP3009_SIGNATURE);
    expect(prepared.paymentSignatureHeader.length).toBeGreaterThan(20);
    expect(prepared.eip3009TransferMode.kind).toBe("sdkDefaultAbsent");
    expect(prepared.sdkPackages.fetch).toBeNull();
    expect(prepared.signerCalls).toBe(1);
  });

  it("prepares AgentKoin exact mock payload with explicit eip3009", async () => {
    const prepared = await prepareMockPaymentPayload({
      envelope: AGENTKOIN_ENVELOPE,
      pinnedOffer: agentKoinExactPin,
      gate: armedGate,
    });
    expect(prepared.pinnedOffer.payTo).toBe(agentKoinExactPin.payTo);
    expect(prepared.eip3009TransferMode.kind).toBe("explicit");
  });

  it("prepares Agent402 and PGA Base Mainnet mock payloads", async () => {
    const a = await prepareMockPaymentPayload({
      envelope: AGENT402_ENVELOPE,
      pinnedOffer: agent402Pin,
      gate: armedGate,
    });
    const b = await prepareMockPaymentPayload({
      envelope: PGA_ENVELOPE,
      pinnedOffer: pgaPin,
      gate: armedGate,
    });
    expect(a.pinnedOffer.network).toBe("eip155:8453");
    expect(b.pinnedOffer.amount).toBe("7000");
  });

  it("fails closed when gate is not armed", async () => {
    await expect(
      prepareMockPaymentPayload({
        envelope: JAMBO_ENVELOPE,
        pinnedOffer: jamboPin,
        gate: mergeGate({ mockPathArmed: false }),
      }),
    ).rejects.toThrow(/denied|mockPathArmed/);
  });

  it("fails closed on REJECT_ALL signer", async () => {
    await expect(
      prepareMockPaymentPayload({
        envelope: JAMBO_ENVELOPE,
        pinnedOffer: jamboPin,
        gate: armedGate,
        signer: createGuardedMockSigner({ mode: "REJECT_ALL" }),
      }),
    ).rejects.toThrow(/OFFLINE_SYNTHETIC_ONLY|REJECT_ALL|SIGNER/);
  });

  it("does not fall back to alternate accept when pin mismatches envelope sister offer", async () => {
    await expect(
      prepareMockPaymentPayload({
        envelope: AGENTKOIN_ENVELOPE,
        pinnedOffer: {
          ...agentKoinExactPin,
          amount: "1",
        },
        gate: armedGate,
      }),
    ).rejects.toThrow(/not present|mismatch|denied|fail/i);
  });
});

describe("D9.2-A2 mock transport + outcome", () => {
  it("unpaid mock fetch never auto-pays", () => {
    const res = unpaidMockFetch({
      status: 402,
      headers: { "PAYMENT-REQUIRED": "fixture" },
      body: { error: "Payment required" },
    });
    expect(res.autoPaid).toBe(false);
    expect(res.networkIssued).toBe(false);
  });

  it("paid mock transport binds destination and records without network I/O", async () => {
    const prepared = await prepareMockPaymentPayload({
      envelope: JAMBO_ENVELOPE,
      pinnedOffer: jamboPin,
      gate: armedGate,
    });
    const binding = {
      method: "GET",
      url: jamboPin.resourceUrl!,
      body: null,
      timeoutMs: 5_000,
      attemptId: "attempt-1",
      authorizationFingerprint: "offline-mock-only",
      paymentHeaderName: "PAYMENT-SIGNATURE" as const,
    };
    const transport = createMockPaymentTransport({ allowedBinding: binding });
    const result = transport.submitPaidMock({
      binding,
      paymentSignatureHeader: prepared.paymentSignatureHeader,
      responseFixture: {
        status: 200,
        headers: {},
        body: { ok: true },
        networkIssued: false,
        synthetic: true,
      },
    });
    expect(result.networkIssued).toBe(false);
    expect(transport.calls).toHaveLength(1);

    const outcome = classifyAfterMockPaidSubmit({
      transportStatus: result.status,
      paymentResponse: parsePaymentResponseHeader((n) => result.headers[n] ?? null),
    });
    expect(outcome.settlementClaimed).toBe(false);
    expect(outcome.facilitatorVerified).toBe(false);
    expect(outcome.success).toBe(false);
    expect(outcome.classification).toBe("MOCK_PAID_REQUEST_RECORDED");
  });

  it("denyRealFetch isolates paid network", () => {
    expect(() => denyRealFetch()).toThrow(/Real fetch is disabled/);
  });

  it("settlement success in decoded fixture is still not claimed", () => {
    const outcome = classifyBuyerOutcome({
      classification: "SETTLEMENT_NOT_CLAIMED",
      notes: ["fixture only"],
    });
    expect(outcome.settlementClaimed).toBe(false);
  });
});

describe("D9.2-A2 coexistence with facilitator-unverified policy", () => {
  it("SDK-supported + structurally compatible + facilitator unknown remains non-authorizing", () => {
    const parsed = parseHttp402Challenge({
      httpStatus: 402,
      headers: {
        "PAYMENT-REQUIRED": Buffer.from(
          JSON.stringify(JAMBO_ENVELOPE),
          "utf8",
        ).toString("base64url"),
      },
      body: null,
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const policy = evaluateOfferPolicy(parsed);
    expect(policy.anyStructurallyCompatible).toBe(true);
    // Facilitator remains unverified in reasons for compatible offers.
    const reasons = policy.evaluations.flatMap((e) => e.reasonCodes);
    expect(reasons).toContain("facilitatorCompatibilityUnverified");
    const gate = mergeGate({
      structurallyCompatible: policy.anyStructurallyCompatible,
      policyPass: policy.anyPolicyPass,
      mockPathArmed: false,
    });
    expect(evaluateOfflineMockPrepPermission(gate).allowed).toBe(false);
    expect(gate.paymentExecutionAuthorization).toBe(false);
    expect(gate.optionBActive).toBe(false);
  });
});

describe("D9.2-A2 unsupported mechanisms", () => {
  it.each([
    ["upto"],
    ["auth-capture"],
    ["agentcoin-escrow"],
  ])("rejects scheme %s", (scheme) => {
    expect(() => assertSchemeInBuyerScope(scheme)).toThrow(/scope/);
  });

  it("rejects permit2 transfer method", () => {
    expect(() =>
      pinExactEip3009Offer({
        offer: {
          scheme: "exact",
          network: "eip155:84532",
          asset: APPROVED_SEPOLIA_TEST_USDC,
          amount: "1000",
          payTo: jamboPin.payTo,
          maxTimeoutSeconds: 300,
          extra: {
            name: "USDC",
            version: "2",
            assetTransferMethod: "permit2",
          },
        },
      }),
    ).toThrow(/permit2|transfer/i);
  });
});
