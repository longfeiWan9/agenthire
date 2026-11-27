/**
 * D9.1-B — Expanded discovery offline helpers.
 * STRICTLY_OFFLINE / NO_LIVE_PAYMENT / NO_SIGNING / NO_NETWORK.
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
import {
  buildD91bIdentityKey,
  classifyCapabilityRelevance,
  classifyX402Evidence,
  dedupeDiscoveredAgents,
  isPreviouslyKnownAgent,
} from "../src/providers/d91b-discovery.ts";

describe("D9.1-B expanded discovery helpers", () => {
  it("builds stable identity keys and excludes previously known agents", () => {
    expect(
      buildD91bIdentityKey({
        chainId: 8453,
        registryAddress: IDENTITY_REGISTRY_ADDRESSES.baseMainnet,
        agentId: "94639",
      }),
    ).toBe(
      `eip155:8453/${IDENTITY_REGISTRY_ADDRESSES.baseMainnet.toLowerCase()}/94639`,
    );
    expect(
      isPreviouslyKnownAgent({
        chainId: 8453,
        registryAddress: IDENTITY_REGISTRY_ADDRESSES.baseMainnet,
        agentId: 19353,
      }),
    ).toBe(true);
    expect(
      isPreviouslyKnownAgent({
        chainId: 84532,
        registryAddress: IDENTITY_REGISTRY_ADDRESSES.baseSepolia,
        agentId: "10494",
      }),
    ).toBe(false);
  });

  it("deduplicates identities and can collapse duplicate operators", () => {
    const result = dedupeDiscoveredAgents(
      [
        {
          chainId: 8453,
          registryAddress: IDENTITY_REGISTRY_ADDRESSES.baseMainnet,
          agentId: "94639",
          ownerAddress: "0xaaa",
        },
        {
          chainId: 84532,
          registryAddress: IDENTITY_REGISTRY_ADDRESSES.baseSepolia,
          agentId: "10494",
          ownerAddress: "0xbbb",
          name: "AgentKoin",
        },
        {
          chainId: 84532,
          registryAddress: IDENTITY_REGISTRY_ADDRESSES.baseSepolia,
          agentId: "10494",
          ownerAddress: "0xbbb",
          name: "AgentKoin dup",
        },
        {
          chainId: 84532,
          registryAddress: IDENTITY_REGISTRY_ADDRESSES.baseSepolia,
          agentId: "368",
          ownerAddress: "0xbbb",
          name: "Jambo",
        },
      ],
      { excludeKnown: true, keepOnePerOwner: true },
    );
    expect(result.excludedKnown).toBe(1);
    expect(result.duplicateIdentities).toBe(1);
    expect(result.duplicateOwnersCollapsed).toBe(1);
    expect(result.unique).toHaveLength(1);
    expect(result.unique[0]?.agentId).toBe("10494");
  });

  it("classifies capability relevance without inventing quality scores", () => {
    expect(
      classifyCapabilityRelevance("Base wallet facts and wallet activity summary"),
    ).toBe("HIGH");
    expect(classifyCapabilityRelevance("smart contract security audit scanner")).toBe(
      "MEDIUM",
    );
    expect(classifyCapabilityRelevance("uuid generator utility")).toBe("LOW");
    expect(classifyCapabilityRelevance("")).toBe("UNKNOWN");
  });

  it("distinguishes advertised x402 from observed compatible challenges", () => {
    expect(classifyX402Evidence({ x402Advertised: true })).toBe("advertised_only");
    expect(
      classifyX402Evidence({ x402Advertised: true, httpStatus: 200 }),
    ).toBe("informational_discovery");
    expect(
      classifyX402Evidence({
        httpStatus: 402,
        challengeParseOk: true,
        structurallyCompatible: true,
      }),
    ).toBe("structurally_compatible");
    expect(
      classifyX402Evidence({
        httpStatus: 402,
        challengeParseOk: true,
        structurallyCompatible: false,
      }),
    ).toBe("ineligible_policy");
  });

  it("evaluates Sepolia exact USDC as structurally compatible under existing policy", () => {
    const body = {
      x402Version: 2,
      accepts: [
        {
          scheme: "exact",
          network: "eip155:84532",
          maxAmountRequired: "10000",
          asset: APPROVED_SEPOLIA_TEST_USDC,
          payTo: "0x6A32bC3Bb5eA1dc814f14E29e6f026535129A84f",
          maxTimeoutSeconds: 300,
        },
      ],
    };
    const parsed = parseHttp402Challenge({
      fixtureKind: "synthetic",
      httpStatus: 402,
      headers: { "payment-required": encodePaymentRequiredBase64(body) },
      body,
    });
    const policy = evaluateOfferPolicy(parsed);
    expect(policy.anyStructurallyCompatible).toBe(true);
    expect(policy.anyPolicyPass).toBe(false);
  });

  it("rejects cross-network USDC substitution and unsupported schemes", () => {
    const cross = {
      x402Version: 2,
      accepts: [
        {
          scheme: "exact",
          network: "eip155:84532",
          maxAmountRequired: "1000",
          asset: APPROVED_MAINNET_USDC,
          payTo: "0x6A32bC3Bb5eA1dc814f14E29e6f026535129A84f",
          maxTimeoutSeconds: 300,
        },
      ],
    };
    const crossParsed = parseHttp402Challenge({
      fixtureKind: "synthetic",
      httpStatus: 402,
      headers: { "payment-required": encodePaymentRequiredBase64(cross) },
      body: cross,
    });
    expect(evaluateOfferPolicy(crossParsed).anyStructurallyCompatible).toBe(false);

    const authCapture = {
      x402Version: 2,
      accepts: [
        {
          scheme: "auth-capture",
          network: "eip155:84532",
          maxAmountRequired: "1000",
          asset: APPROVED_SEPOLIA_TEST_USDC,
          payTo: "0x6A32bC3Bb5eA1dc814f14E29e6f026535129A84f",
          maxTimeoutSeconds: 300,
        },
      ],
    };
    const authParsed = parseHttp402Challenge({
      fixtureKind: "synthetic",
      httpStatus: 402,
      headers: { "payment-required": encodePaymentRequiredBase64(authCapture) },
      body: authCapture,
    });
    // Parser may retain the entry; policy must not treat non-exact as compatible.
    const policy = evaluateOfferPolicy(authParsed);
    expect(policy.anyStructurallyCompatible).toBe(false);
  });

  it("does not promote unverified candidates into curated-catalog semantics", () => {
    // Research inventory may retain UNVERIFIED rows; curated promotion requires
    // explicit human decision — helpers never set marketplace-active flags.
    const relevance = classifyCapabilityRelevance("research agent");
    const evidence = classifyX402Evidence({ x402Advertised: true });
    expect(relevance).toBe("MEDIUM");
    expect(evidence).toBe("advertised_only");
    expect(evidence).not.toBe("structurally_compatible");
  });
});
