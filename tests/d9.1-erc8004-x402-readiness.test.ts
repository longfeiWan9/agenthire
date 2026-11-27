/**
 * D9.1 — ERC-8004 registered agent & x402 payment readiness (offline).
 *
 * STRICTLY_OFFLINE / NO_LIVE_PAYMENT / NO_SIGNING / NO_NETWORK.
 * Fixtures are synthetic shapes inspired by D9.1 unpaid observations;
 * they do not replay live network I/O.
 */

import { describe, expect, it } from "vitest";
import {
  encodePaymentRequiredBase64,
  parseHttp402Challenge,
} from "../src/x402/challenge-parser.ts";
import {
  evaluateOfferPolicy,
  evaluateProviderClaimWithoutChallenge,
} from "../src/x402/offer-policy.ts";
import {
  APPROVED_MAINNET_USDC,
  APPROVED_SEPOLIA_TEST_USDC,
  APPROVED_X402_SCHEME,
  APPROVED_X402_VERSION,
} from "../src/x402/challenge-types.ts";
import { IDENTITY_REGISTRY_ADDRESSES } from "../src/config/chains.ts";

const FIXTURE_KIND = "synthetic" as const;
const AGENT402_PAY_TO = "0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0";
const AGENT_ZERO_PAY_TO = "0xaCd134d2AAd0b868EDb395F7d151864188caaF1a";
const AGENT_ZERO_WALLET = "0xB9148CD4157AD89691f86b762E9e1A166b788D45";

function exactOffer(overrides?: Record<string, unknown>): Record<string, unknown> {
  return {
    scheme: APPROVED_X402_SCHEME,
    network: "eip155:8453",
    maxAmountRequired: "1000",
    resource: "https://example.test/paid",
    description: "synthetic d9.1",
    mimeType: "application/json",
    payTo: AGENT402_PAY_TO,
    maxTimeoutSeconds: 300,
    asset: APPROVED_MAINNET_USDC,
    ...overrides,
  };
}

function envelope(accepts: Record<string, unknown>[], extra?: Record<string, unknown>) {
  return {
    x402Version: APPROVED_X402_VERSION,
    error: "Payment required",
    accepts,
    ...extra,
  };
}

describe("D9.1 ERC-8004 + x402 readiness (offline)", () => {
  it("registered agent with valid Mainnet USDC exact challenge is structurally compatible", () => {
    const body = envelope([exactOffer()]);
    const parsed = parseHttp402Challenge({
      fixtureKind: FIXTURE_KIND,
      httpStatus: 402,
      headers: {
        "payment-required": encodePaymentRequiredBase64(body),
      },
      body,
    });
    expect(parsed.ok).toBe(true);
    const policy = evaluateOfferPolicy(parsed, { paymentApprovalGranted: false });
    expect(policy.anyStructurallyCompatible).toBe(true);
    expect(policy.anyPolicyPass).toBe(false);
    expect(policy.evaluations[0]?.reasonCodes).toContain("paymentApprovalNotGranted");
    expect(policy.evaluations[0]?.requirement?.network).toBe("eip155:8453");
    expect(policy.evaluations[0]?.requirement?.asset).toBe(APPROVED_MAINNET_USDC);
  });

  it("x402 advertisement without an observed challenge never passes policy", () => {
    const policy = evaluateProviderClaimWithoutChallenge({
      x402Advertised: true,
      advertisedNetworks: ["eip155:8453"],
      paymentApprovalGranted: false,
    });
    expect(policy.anyStructurallyCompatible).toBe(false);
    expect(policy.anyPolicyPass).toBe(false);
  });

  it("standalone x402 seller shape (no ERC-8004 fields) can still parse structurally", () => {
    const body = envelope([
      exactOffer({
        payTo: "0x00000000000000000000000000000000000000Bb",
        resource: "https://diagnostic.example/paid",
      }),
    ]);
    const parsed = parseHttp402Challenge({
      fixtureKind: FIXTURE_KIND,
      httpStatus: 402,
      headers: { "payment-required": encodePaymentRequiredBase64(body) },
      body,
    });
    expect(parsed.ok).toBe(true);
    const policy = evaluateOfferPolicy(parsed);
    expect(policy.anyStructurallyCompatible).toBe(true);
    // Registration is out of band — structural x402 ≠ Category A identity proof.
    expect(IDENTITY_REGISTRY_ADDRESSES.baseMainnet).toMatch(/^0x8004/);
  });

  it("HTTP 402 with malformed requirements fails closed", () => {
    const parsed = parseHttp402Challenge({
      fixtureKind: FIXTURE_KIND,
      httpStatus: 402,
      headers: { "payment-required": "not-valid-base64!!!" },
      body: { broken: true },
    });
    expect(parsed.ok).toBe(false);
    const policy = evaluateOfferPolicy(parsed);
    expect(policy.anyStructurallyCompatible).toBe(false);
    expect(policy.anyPolicyPass).toBe(false);
  });

  it("HTTP 200 informational x402 discovery is not a payable challenge", () => {
    const parsed = parseHttp402Challenge({
      fixtureKind: FIXTURE_KIND,
      httpStatus: 200,
      headers: { "content-type": "application/json" },
      body: {
        x402Version: 2,
        status: "offline",
        resources: [],
      },
    });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.reason).toBe("notHttp402");
    }
  });

  it("PoW alternate path is not treated as x402 settlement proof", () => {
    const body = envelope([exactOffer()], {
      altPayment: {
        protocol: "proof-of-work",
        challengeUrl: "https://example.test/api/pow/challenge?slug=demo",
      },
    });
    const parsed = parseHttp402Challenge({
      fixtureKind: FIXTURE_KIND,
      httpStatus: 402,
      headers: {
        "payment-required": encodePaymentRequiredBase64(body),
        "x-pow-challenge": "https://example.test/api/pow/challenge?slug=demo",
      },
      body,
    });
    expect(parsed.ok).toBe(true);
    const policy = evaluateOfferPolicy(parsed);
    // Structural compatibility may hold for the USDC offer, but PoW is not settlement.
    expect(policy.anyPolicyPass).toBe(false);
    expect(policy.evaluations.some((e) => e.reasonCodes.includes("paymentApprovalNotGranted"))).toBe(
      true,
    );
  });

  it("registration/payment network mismatch is evaluated under dual-network policy", () => {
    // Agent registered on Sepolia, challenge pays on Mainnet USDC — still structurally
    // compatible for payment network; registration network is independent.
    const body = envelope([exactOffer({ network: "eip155:8453", asset: APPROVED_MAINNET_USDC })]);
    const parsed = parseHttp402Challenge({
      fixtureKind: FIXTURE_KIND,
      httpStatus: 402,
      headers: { "payment-required": encodePaymentRequiredBase64(body) },
      body,
    });
    const policy = evaluateOfferPolicy(parsed);
    expect(policy.anyStructurallyCompatible).toBe(true);
    expect(IDENTITY_REGISTRY_ADDRESSES.baseSepolia).toBe(
      "0x8004A818BFB912233c491871b3d84c89A494BD9e",
    );
  });

  it("unsupported payment asset is rejected", () => {
    const body = envelope([
      exactOffer({
        asset: "0x00000000000000000000000000000000000000Cc",
      }),
    ]);
    const parsed = parseHttp402Challenge({
      fixtureKind: FIXTURE_KIND,
      httpStatus: 402,
      headers: { "payment-required": encodePaymentRequiredBase64(body) },
      body,
    });
    const policy = evaluateOfferPolicy(parsed);
    expect(policy.anyStructurallyCompatible).toBe(false);
    expect(policy.evaluations[0]?.reasonCodes).toContain("assetNotApprovedUsdcForNetwork");
  });

  it("missing facilitator information is not treated as verified compatibility", () => {
    const body = envelope([exactOffer()]);
    const parsed = parseHttp402Challenge({
      fixtureKind: FIXTURE_KIND,
      httpStatus: 402,
      headers: { "payment-required": encodePaymentRequiredBase64(body) },
      body,
    });
    const policy = evaluateOfferPolicy(parsed, { paymentApprovalGranted: false });
    expect(policy.anyStructurallyCompatible).toBe(true);
    expect(policy.evaluations[0]?.reasonCodes).toContain("facilitatorCompatibilityUnverified");
    expect(policy.anyPolicyPass).toBe(false);
  });

  it("unavailable/timed-out provider leaves no challenge and no policy pass", () => {
    const policy = evaluateOfferPolicy(null);
    expect(policy.parseOk).toBe(false);
    expect(policy.anyStructurallyCompatible).toBe(false);
    expect(policy.anyPolicyPass).toBe(false);
  });

  it("historical settlement claims are not AgentHire settlement proof", () => {
    // Presence of a provider-claimed payee / amount never flips policyPass offline.
    const body = envelope([
      exactOffer({
        payTo: AGENT_ZERO_PAY_TO,
        maxAmountRequired: "10000",
        resource: "https://api.onchainagentintel.io/v1/intel/agent_profile",
      }),
    ]);
    const parsed = parseHttp402Challenge({
      fixtureKind: FIXTURE_KIND,
      httpStatus: 402,
      headers: { "payment-required": encodePaymentRequiredBase64(body) },
      body,
    });
    const policy = evaluateOfferPolicy(parsed, { paymentApprovalGranted: false });
    expect(policy.anyStructurallyCompatible).toBe(true);
    expect(policy.anyPolicyPass).toBe(false);
    expect(AGENT_ZERO_PAY_TO.toLowerCase()).not.toBe(AGENT_ZERO_WALLET.toLowerCase());
  });

  it("Sepolia exact USDC remains structurally compatible under D8.7", () => {
    const body = envelope([
      exactOffer({
        network: "eip155:84532",
        asset: APPROVED_SEPOLIA_TEST_USDC,
        maxAmountRequired: "2500",
      }),
    ]);
    const parsed = parseHttp402Challenge({
      fixtureKind: FIXTURE_KIND,
      httpStatus: 402,
      headers: { "payment-required": encodePaymentRequiredBase64(body) },
      body,
    });
    const policy = evaluateOfferPolicy(parsed);
    expect(policy.anyStructurallyCompatible).toBe(true);
  });

  it("cross-network USDC substitution is rejected", () => {
    const body = envelope([
      exactOffer({
        network: "eip155:84532",
        asset: APPROVED_MAINNET_USDC,
      }),
    ]);
    const parsed = parseHttp402Challenge({
      fixtureKind: FIXTURE_KIND,
      httpStatus: 402,
      headers: { "payment-required": encodePaymentRequiredBase64(body) },
      body,
    });
    const policy = evaluateOfferPolicy(parsed);
    expect(policy.anyStructurallyCompatible).toBe(false);
  });

  it("Agent Zero dual-wire shape: prefer PAYMENT-REQUIRED CAIP-2 header over body alias", () => {
    const headerEnvelope = envelope([
      exactOffer({
        payTo: AGENT_ZERO_PAY_TO,
        maxAmountRequired: "10000",
        resource: "https://api.onchainagentintel.io/v1/intel/agent_profile",
      }),
    ]);
    const bodyV1Alias = {
      x402Version: 1,
      accepts: [
        {
          scheme: "exact",
          network: "base",
          maxAmountRequired: "10000",
          payTo: AGENT_ZERO_PAY_TO,
          asset: APPROVED_MAINNET_USDC,
          maxTimeoutSeconds: 300,
        },
      ],
    };
    const parsed = parseHttp402Challenge({
      fixtureKind: FIXTURE_KIND,
      httpStatus: 402,
      headers: { "payment-required": encodePaymentRequiredBase64(headerEnvelope) },
      body: bodyV1Alias,
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.challenge.x402Version).toBe(2);
      expect(parsed.challenge.accepts[0]?.network).toBe("eip155:8453");
    }
    const policy = evaluateOfferPolicy(parsed);
    expect(policy.anyStructurallyCompatible).toBe(true);
  });
});
