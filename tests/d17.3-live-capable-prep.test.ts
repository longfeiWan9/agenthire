/**
 * D17.3 — Live-capable prep dispositions + QI ExperimentScope mapping.
 * NO_LIVE_PAYMENT / NO_SIGNING
 */

import { describe, expect, it } from "vitest";
import {
  D173_CANDIDATE_LIVE_PREP,
  d173LivePrepForPathKind,
} from "../src/payment/execution-prep/d173-live-capable-prep.ts";
import {
  createQuickIntelMainnetExperimentScope,
  createSys84MainnetExperimentScope,
  createAgentKoinSepoliaExperimentScope,
} from "../src/payment/execution-prep/experiment-scope.ts";
import { resolveExperimentScopeForHirePath } from "../src/payment/execution-prep/hire-scoped-handler-chain.ts";

describe("D17.3 live-capable prep dispositions", () => {
  it("keeps three candidates classified with fail-closed paid Authorize", () => {
    expect(D173_CANDIDATE_LIVE_PREP).toHaveLength(3);
    for (const c of D173_CANDIDATE_LIVE_PREP) {
      expect(c.offlineAdapter).toBe(true);
      expect(c.historicallyVerifiedLivePaid).toBe(false);
      expect(c.paidAuthorizeExecutable).toBe(false);
    }
    expect(d173LivePrepForPathKind("quickintel-draft")?.disposition).toBe(
      "LIVE-CAPABLE PREPARATION PASS",
    );
    expect(d173LivePrepForPathKind("sys84-draft")?.disposition).toBe(
      "OFFLINE INTEGRATED — LIVE PREPARATION BLOCKED",
    );
    expect(d173LivePrepForPathKind("agentkoin-draft")?.disposition).toBe(
      "OFFLINE INTEGRATED — LIVE PREPARATION BLOCKED",
    );
  });

  it("maps quickintel-draft to ExperimentScope without silent Jambo fallback", () => {
    const resolved = resolveExperimentScopeForHirePath("quickintel-draft", {
      approvedQuery: {
        chain: "base",
        address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      },
    });
    expect(resolved.label).toBe("quickintel");
    expect(resolved.scope.method).toBe("GET");
    expect(resolved.scope.maxAmountAtomic).toBe("30000");
    expect(resolved.mainnetPaymentExecutable).toBe(false);
    expect(resolved.authorizeExecutable).toBe(false);
  });

  it("builds scopes with expected payTo ceilings", () => {
    expect(createQuickIntelMainnetExperimentScope().payTo.toLowerCase()).toBe(
      "0x3dbdfb6e5dcfa8f51aa07bc3adf18a62b186c362",
    );
    expect(createSys84MainnetExperimentScope().maxAmountAtomic).toBe("50000");
    expect(createAgentKoinSepoliaExperimentScope().chainId).toBe(84532);
  });

  it("refuses sys84/agentkoin pathKinds in hire-scoped mapping (blocked)", () => {
    expect(() => resolveExperimentScopeForHirePath("sys84-draft")).toThrow(
      /no ExperimentScope mapping/,
    );
    expect(() => resolveExperimentScopeForHirePath("agentkoin-draft")).toThrow(
      /no ExperimentScope mapping/,
    );
  });
});
