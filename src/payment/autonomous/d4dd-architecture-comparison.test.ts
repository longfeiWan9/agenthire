import { describe, expect, it } from "vitest";
import {
  NON_NEGOTIABLES,
  buildArchitectureScorecards,
  buildDecisionRecommendation,
} from "./d4dd-architecture-comparison.js";

describe("D15.3-D4D-D architecture comparison", () => {
  it("scores four architectures without claiming production-ready", () => {
    const cards = buildArchitectureScorecards();
    expect(cards).toHaveLength(4);
    for (const c of cards) {
      expect(c.productionReady).toBe(false);
      expect(c.mainBlockers.length).toBeGreaterThan(0);
    }
  });

  it("marks ERC-7710 failing independent-seller non-negotiables", () => {
    const a = buildArchitectureScorecards().find((c) => c.id === "A_erc7710");
    expect(a?.failsNonNegotiables).toEqual(expect.arrayContaining([9, 10]));
    expect(a?.onChainAggregateEnforcement).toBe("YES");
  });

  it("marks EIP-3009 session EOA failing on-chain aggregate NN#5", () => {
    const b = buildArchitectureScorecards().find(
      (c) => c.id === "B_eip3009_session_eoa",
    );
    expect(b?.failsNonNegotiables).toEqual(expect.arrayContaining([5]));
    expect(b?.onChainAggregateEnforcement).toBe("NO");
  });

  it("recommends PARTIAL primary B with fallback A and no AgentHire seller as interop proof", () => {
    const d = buildDecisionRecommendation();
    expect(d.verdict).toBe("PARTIAL");
    expect(d.noneSatisfiesAllNonNegotiables).toBe(true);
    expect(d.primary).toBe("B_eip3009_session_eoa");
    expect(d.fallback).toBe("A_erc7710");
    expect(d.doNotBuildAgentHireSellerAsInteropProof).toBe(true);
    expect(Object.keys(NON_NEGOTIABLES)).toHaveLength(10);
  });
});
