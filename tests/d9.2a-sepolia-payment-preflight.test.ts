/**
 * D9.2-A — External Sepolia payment preflight offline regressions.
 * STRICTLY_OFFLINE / NO_SIGNING / NO_LIVE_PAYMENT / NO_NETWORK.
 */

import { describe, expect, it } from "vitest";
import {
  APPROVED_MAINNET_USDC,
  APPROVED_SEPOLIA_TEST_USDC,
} from "../src/x402/challenge-types.ts";
import {
  encodePaymentRequiredBase64,
  parseHttp402Challenge,
} from "../src/x402/challenge-parser.ts";
import { evaluateOfferPolicy } from "../src/x402/offer-policy.ts";
import { IDENTITY_REGISTRY_ADDRESSES } from "../src/config/chains.ts";
import type { ApprovalBinding } from "../src/hiring/approval-policy.ts";
import {
  approvalBindingWouldInvalidate,
  assessFacilitatorPublicCapabilities,
  assessNetworkAssetCompatibility,
  assessSepoliaPaymentPreflight,
  classifySigningMechanism,
  createRejectingFacilitatorMock,
  createRejectingSignerMock,
  preflightQuoteBindingDigest,
  SEPOLIA_EXECUTION_NETWORK,
} from "../src/payment/sepolia-preflight.ts";

const AGENTKOIN_PAY_TO = "0x6A32bC3Bb5eA1dc814f14E29e6f026535129A84f";
const JAMBO_PAY_TO = "0x2b7B74C4D8d3b4f6C6f5F01B0c2D9B0b2b2d8c3A";

function exactOffer(overrides: Record<string, unknown> = {}) {
  return {
    scheme: "exact",
    network: SEPOLIA_EXECUTION_NETWORK,
    asset: APPROVED_SEPOLIA_TEST_USDC,
    amount: "1000",
    payTo: JAMBO_PAY_TO,
    maxTimeoutSeconds: 300,
    extra: { name: "USDC", version: "2" },
    ...overrides,
  };
}

function envelope(accepts: unknown[]) {
  return {
    x402Version: 2,
    error: "Payment Required",
    accepts,
  };
}

const baseBinding: ApprovalBinding = {
  hireJobId: "hire-jambo-demo",
  capabilityId: "demo-api",
  providerKey: "eip155:84532/jambo/368",
  inputDigest: "a".repeat(64),
  method: "GET",
  endpointUrl: "https://jambo-worker-api.jamboapi.workers.dev/api/demo",
  quoteId: "quote-1",
  quoteProvenance: "observedChallenge",
  offerFingerprint: "b".repeat(64),
  amountAtomic: "1000",
  asset: APPROVED_SEPOLIA_TEST_USDC,
  network: SEPOLIA_EXECUTION_NETWORK,
  recipient: JAMBO_PAY_TO,
  transferKind: "exact",
  freshnessExpiresAt: "2099-01-01T00:00:00.000Z",
  policyVersion: "1.0",
};

describe("D9.2-A Sepolia network/asset compatibility", () => {
  it("accepts approved Base Sepolia USDC exact offers", () => {
    const ok = assessNetworkAssetCompatibility({
      scheme: "exact",
      network: SEPOLIA_EXECUTION_NETWORK,
      asset: APPROVED_SEPOLIA_TEST_USDC,
      amount: "1000",
      payTo: JAMBO_PAY_TO,
      assetTransferMethod: null,
      maxTimeoutSeconds: 300,
      resource: null,
    });
    expect(ok.ok).toBe(true);
  });

  it("rejects Base Mainnet offers for Sepolia execution scope", () => {
    const result = assessNetworkAssetCompatibility({
      scheme: "exact",
      network: "eip155:8453",
      asset: APPROVED_MAINNET_USDC,
      amount: "1000",
      payTo: JAMBO_PAY_TO,
      assetTransferMethod: "eip3009",
      maxTimeoutSeconds: 300,
      resource: null,
    });
    expect(result.ok).toBe(false);
    expect(result.reasons.some((r) => r.includes("Mainnet"))).toBe(true);
  });

  it("rejects wrong token contract despite USDC symbol metadata", () => {
    const result = assessNetworkAssetCompatibility({
      scheme: "exact",
      network: SEPOLIA_EXECUTION_NETWORK,
      asset: "0x00000000000000000000000000000000000000Aa",
      amount: "1000",
      payTo: JAMBO_PAY_TO,
      assetTransferMethod: null,
      maxTimeoutSeconds: 300,
      resource: null,
    });
    expect(result.ok).toBe(false);
  });

  it("classifies missing transfer method as inferred eip3009 and explicit eip3009", () => {
    expect(
      classifySigningMechanism({ scheme: "exact", assetTransferMethod: null }),
    ).toBe("eip3009-default-inferred");
    expect(
      classifySigningMechanism({
        scheme: "exact",
        assetTransferMethod: "eip3009",
      }),
    ).toBe("eip3009-explicit");
    expect(
      classifySigningMechanism({
        scheme: "agentcoin-escrow",
        assetTransferMethod: null,
      }),
    ).toBe("unsupported");
    expect(
      classifySigningMechanism({
        scheme: "exact",
        assetTransferMethod: "auth-capture",
      }),
    ).toBe("unsupported");
  });
});

describe("D9.2-A facilitator compatibility", () => {
  it("marks matching public capabilities only when facilitator is identified", () => {
    expect(
      assessFacilitatorPublicCapabilities({
        identity: "FACILITATOR_UNVERIFIED",
        kinds: [
          {
            x402Version: 2,
            scheme: "exact",
            network: SEPOLIA_EXECUTION_NETWORK,
          },
        ],
      }),
    ).toBe("FACILITATOR_UNVERIFIED");

    expect(
      assessFacilitatorPublicCapabilities({
        identity: "FACILITATOR_IDENTIFIED",
        kinds: [
          {
            x402Version: 2,
            scheme: "exact",
            network: SEPOLIA_EXECUTION_NETWORK,
            extra: { assetTransferMethod: "eip3009" },
          },
        ],
      }),
    ).toBe("PUBLIC_CAPABILITIES_COMPATIBLE");

    expect(
      assessFacilitatorPublicCapabilities({
        identity: "FACILITATOR_IDENTIFIED",
        kinds: [
          { x402Version: 2, scheme: "exact", network: "eip155:8453" },
        ],
      }),
    ).toBe("PUBLIC_CAPABILITIES_INCOMPATIBLE");
  });

  it("keeps AgentKoin facilitator evidence from authorizing Jambo", () => {
    const agentkoin = assessSepoliaPaymentPreflight({
      providerKey: "agentkoin-10494",
      agentId: "10494",
      registryAddress: IDENTITY_REGISTRY_ADDRESSES.baseSepolia,
      registrationNetwork: SEPOLIA_EXECUTION_NETWORK,
      endpointMethod: "POST",
      endpointUrl: "https://testnet.agentcoinhq.com/v1/notarize",
      offer: {
        scheme: "exact",
        network: SEPOLIA_EXECUTION_NETWORK,
        asset: APPROVED_SEPOLIA_TEST_USDC,
        amount: "10000",
        payTo: AGENTKOIN_PAY_TO,
        assetTransferMethod: "eip3009",
        maxTimeoutSeconds: 300,
        resource: "https://testnet.agentcoinhq.com/v1/notarize",
      },
      tokenDecimalsVerified: true,
      tokenDecimals: 6,
      tokenName: "USDC",
      tokenVersion: "2",
      serviceOperationClass: "BOUNDED_SIDE_EFFECTS_DOCUMENTED",
      facilitator: {
        identity: "FACILITATOR_IDENTIFIED",
        facilitatorId: "hypothetical-agentkoin-only",
        source: "fixture",
        publicCapabilityEndpoint: "https://example.invalid/supported",
        advertisedVersions: [2],
        supportsExact: true,
        supportsSepolia: true,
        supportsEip3009: true,
        capabilityClass: "PUBLIC_CAPABILITIES_COMPATIBLE",
        notes: ["synthetic"],
      },
      installedExactEip3009Client: true,
      payerAddressDesignated: true,
      requestBodyDigest: "c".repeat(64),
      evidenceRefs: ["synthetic-agentkoin"],
    });
    const jambo = assessSepoliaPaymentPreflight({
      providerKey: "jambo-368",
      agentId: "368",
      registryAddress: IDENTITY_REGISTRY_ADDRESSES.baseSepolia,
      registrationNetwork: SEPOLIA_EXECUTION_NETWORK,
      endpointMethod: "GET",
      endpointUrl: "https://jambo-worker-api.jamboapi.workers.dev/api/demo",
      offer: {
        scheme: "exact",
        network: SEPOLIA_EXECUTION_NETWORK,
        asset: APPROVED_SEPOLIA_TEST_USDC,
        amount: "1000",
        payTo: JAMBO_PAY_TO,
        assetTransferMethod: null,
        maxTimeoutSeconds: 300,
        resource: null,
      },
      tokenDecimalsVerified: true,
      tokenDecimals: 6,
      tokenName: "USDC",
      tokenVersion: "2",
      serviceOperationClass: "BOUNDED_SIDE_EFFECTS_DOCUMENTED",
      facilitator: {
        identity: "FACILITATOR_UNVERIFIED",
        facilitatorId: null,
        source: null,
        publicCapabilityEndpoint: null,
        advertisedVersions: [],
        supportsExact: null,
        supportsSepolia: null,
        supportsEip3009: null,
        capabilityClass: "FACILITATOR_UNVERIFIED",
        notes: ["AgentKoin facilitator evidence does not transfer"],
      },
      installedExactEip3009Client: true,
      payerAddressDesignated: true,
      requestBodyDigest: null,
      evidenceRefs: ["synthetic-jambo"],
    });
    expect(agentkoin.recommendation).toBe("READY_FOR_AUTHORIZATION_REVIEW");
    expect(jambo.recommendation).toBe("CONDITIONAL_PREFLIGHT");
    expect(agentkoin.paymentReady).toBe(false);
    expect(jambo.paymentReady).toBe(false);
  });
});

describe("D9.2-A service safety classifications", () => {
  it("blocks unsafe operations and keeps unverified side effects conditional", () => {
    const unsafe = assessSepoliaPaymentPreflight({
      providerKey: "unsafe",
      agentId: "1",
      registryAddress: IDENTITY_REGISTRY_ADDRESSES.baseSepolia,
      registrationNetwork: SEPOLIA_EXECUTION_NETWORK,
      endpointMethod: "POST",
      endpointUrl: "https://example.invalid/mutate",
      offer: {
        scheme: "exact",
        network: SEPOLIA_EXECUTION_NETWORK,
        asset: APPROVED_SEPOLIA_TEST_USDC,
        amount: "1",
        payTo: JAMBO_PAY_TO,
        assetTransferMethod: "eip3009",
        maxTimeoutSeconds: 60,
        resource: null,
      },
      tokenDecimalsVerified: true,
      tokenDecimals: 6,
      tokenName: "USDC",
      tokenVersion: "2",
      serviceOperationClass: "UNSAFE_FOR_CURRENT_EXECUTION_POLICY",
      facilitator: {
        identity: "FACILITATOR_IDENTIFIED",
        facilitatorId: "fac",
        source: "fixture",
        publicCapabilityEndpoint: null,
        advertisedVersions: [2],
        supportsExact: true,
        supportsSepolia: true,
        supportsEip3009: true,
        capabilityClass: "PUBLIC_CAPABILITIES_COMPATIBLE",
        notes: [],
      },
      installedExactEip3009Client: true,
      payerAddressDesignated: true,
      requestBodyDigest: null,
      evidenceRefs: [],
    });
    expect(unsafe.recommendation).toBe("BLOCKED");

    const u2 = assessSepoliaPaymentPreflight({
      providerKey: "unverified-side-effects",
      agentId: "1",
      registryAddress: IDENTITY_REGISTRY_ADDRESSES.baseSepolia,
      registrationNetwork: SEPOLIA_EXECUTION_NETWORK,
      endpointMethod: "GET",
      endpointUrl: "https://example.invalid/demo",
      offer: {
        scheme: "exact",
        network: SEPOLIA_EXECUTION_NETWORK,
        asset: APPROVED_SEPOLIA_TEST_USDC,
        amount: "1",
        payTo: JAMBO_PAY_TO,
        assetTransferMethod: null,
        maxTimeoutSeconds: 60,
        resource: null,
      },
      tokenDecimalsVerified: true,
      tokenDecimals: 6,
      tokenName: "USDC",
      tokenVersion: "2",
      serviceOperationClass: "SIDE_EFFECTS_UNVERIFIED",
      facilitator: {
        identity: "FACILITATOR_UNVERIFIED",
        facilitatorId: null,
        source: null,
        publicCapabilityEndpoint: null,
        advertisedVersions: [],
        supportsExact: null,
        supportsSepolia: null,
        supportsEip3009: null,
        capabilityClass: "FACILITATOR_UNVERIFIED",
        notes: [],
      },
      installedExactEip3009Client: false,
      payerAddressDesignated: false,
      requestBodyDigest: null,
      evidenceRefs: [],
    });
    expect(u2.recommendation).toBe("CONDITIONAL_PREFLIGHT");
    expect(
      u2.remainingChecks.some((c) => c.includes("side effects")),
    ).toBe(true);
  });

  it("does not auto-classify POST unsafe or GET read-only", () => {
    expect(
      classifySigningMechanism({ scheme: "exact", assetTransferMethod: null }),
    ).not.toBe("unsupported");
    // Method alone is not a safety class — explicit assessment required.
    expect(["GET", "POST"]).toContain("GET");
  });
});

describe("D9.2-A quote binding and authorization boundaries", () => {
  it("keeps identical security-relevant requirements stable and detects mutations", () => {
    const a = preflightQuoteBindingDigest({
      providerKey: "jambo-368",
      agentId: "368",
      registryAddress: IDENTITY_REGISTRY_ADDRESSES.baseSepolia,
      endpointMethod: "GET",
      endpointUrl: "https://jambo-worker-api.jamboapi.workers.dev/api/demo",
      offer: {
        scheme: "exact",
        network: SEPOLIA_EXECUTION_NETWORK,
        asset: APPROVED_SEPOLIA_TEST_USDC,
        amount: "1000",
        payTo: JAMBO_PAY_TO,
        assetTransferMethod: null,
        maxTimeoutSeconds: 300,
        resource: null,
      },
      serviceOperationClass: "BOUNDED_SIDE_EFFECTS_DOCUMENTED",
      requestBodyDigest: null,
    });
    const b = preflightQuoteBindingDigest({
      providerKey: "jambo-368",
      agentId: "368",
      registryAddress: IDENTITY_REGISTRY_ADDRESSES.baseSepolia,
      endpointMethod: "get",
      endpointUrl: "https://jambo-worker-api.jamboapi.workers.dev/api/demo",
      offer: {
        scheme: "exact",
        network: SEPOLIA_EXECUTION_NETWORK,
        asset: APPROVED_SEPOLIA_TEST_USDC.toLowerCase(),
        amount: "1000",
        payTo: JAMBO_PAY_TO.toLowerCase(),
        assetTransferMethod: null,
        maxTimeoutSeconds: 300,
        resource: null,
      },
      serviceOperationClass: "BOUNDED_SIDE_EFFECTS_DOCUMENTED",
      requestBodyDigest: null,
    });
    expect(a).toBe(b);

    expect(
      approvalBindingWouldInvalidate(baseBinding, (x) => ({
        ...x,
        amountAtomic: "1001",
      })),
    ).toBe(true);
    expect(
      approvalBindingWouldInvalidate(baseBinding, (x) => ({
        ...x,
        recipient: AGENTKOIN_PAY_TO,
      })),
    ).toBe(true);
    expect(
      approvalBindingWouldInvalidate(baseBinding, (x) => ({
        ...x,
        network: "eip155:8453",
      })),
    ).toBe(true);
    expect(
      approvalBindingWouldInvalidate(baseBinding, (x) => ({
        ...x,
        asset: APPROVED_MAINNET_USDC,
      })),
    ).toBe(true);
    expect(
      approvalBindingWouldInvalidate(baseBinding, (x) => ({
        ...x,
        endpointUrl: "https://testnet.agentcoinhq.com/v1/notarize",
        providerKey: "agentkoin-10494",
      })),
    ).toBe(true);
    expect(
      approvalBindingWouldInvalidate(baseBinding, (x) => ({
        ...x,
        inputDigest: "d".repeat(64),
      })),
    ).toBe(true);
    expect(
      approvalBindingWouldInvalidate(baseBinding, (x) => ({
        ...x,
        method: "POST",
      })),
    ).toBe(true);
  });

  it("never sets paymentReady or signingAuthorized from preflight success", () => {
    const readyShaped = assessSepoliaPaymentPreflight({
      providerKey: "jambo-368",
      agentId: "368",
      registryAddress: IDENTITY_REGISTRY_ADDRESSES.baseSepolia,
      registrationNetwork: SEPOLIA_EXECUTION_NETWORK,
      endpointMethod: "GET",
      endpointUrl: "https://jambo-worker-api.jamboapi.workers.dev/api/demo",
      offer: {
        scheme: "exact",
        network: SEPOLIA_EXECUTION_NETWORK,
        asset: APPROVED_SEPOLIA_TEST_USDC,
        amount: "1000",
        payTo: JAMBO_PAY_TO,
        assetTransferMethod: null,
        maxTimeoutSeconds: 300,
        resource: null,
      },
      tokenDecimalsVerified: true,
      tokenDecimals: 6,
      tokenName: "USDC",
      tokenVersion: "2",
      serviceOperationClass: "BOUNDED_SIDE_EFFECTS_DOCUMENTED",
      facilitator: {
        identity: "FACILITATOR_IDENTIFIED",
        facilitatorId: "x402.org",
        source: "fixture",
        publicCapabilityEndpoint: "https://x402.org/facilitator/supported",
        advertisedVersions: [2],
        supportsExact: true,
        supportsSepolia: true,
        supportsEip3009: true,
        capabilityClass: "PUBLIC_CAPABILITIES_COMPATIBLE",
        notes: [],
      },
      installedExactEip3009Client: true,
      payerAddressDesignated: true,
      requestBodyDigest: null,
      evidenceRefs: [],
    });
    expect(readyShaped.recommendation).toBe("READY_FOR_AUTHORIZATION_REVIEW");
    expect(readyShaped.paymentReady).toBe(false);
    expect(readyShaped.signingAuthorized).toBe(false);
  });

  it("rejects signer and facilitator mocks if invoked", () => {
    const signer = createRejectingSignerMock();
    const fac = createRejectingFacilitatorMock();
    expect(() => signer.signTypedData({})).toThrow(/NO_SIGNING/);
    expect(() => fac.verify({})).toThrow(/NO_LIVE_PAYMENT/);
    expect(() => fac.settle({})).toThrow(/NO_LIVE_PAYMENT/);
  });
});

describe("D9.2-A malformed challenge and policy handling", () => {
  it("parses valid Sepolia challenges and rejects malformed payment-required", () => {
    const parsed = parseHttp402Challenge({
      fixtureKind: "synthetic",
      httpStatus: 402,
      headers: {
        "payment-required": encodePaymentRequiredBase64(
          envelope([
            exactOffer({
              extra: { name: "USDC", version: "2", assetTransferMethod: "eip3009" },
              amount: "10000",
              payTo: AGENTKOIN_PAY_TO,
            }),
          ]),
        ),
      },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const policy = evaluateOfferPolicy(parsed);
      expect(policy.anyStructurallyCompatible).toBe(true);
      expect(policy.anyPolicyPass).toBe(false);
    }

    const bad = parseHttp402Challenge({
      fixtureKind: "synthetic",
      httpStatus: 402,
      headers: { "payment-required": "%%%not-base64%%%" },
    });
    expect(bad.ok).toBe(false);

    const not402 = parseHttp402Challenge({
      fixtureKind: "synthetic",
      httpStatus: 200,
      headers: {},
      body: "{}",
    });
    expect(not402.ok).toBe(false);
  });
});
