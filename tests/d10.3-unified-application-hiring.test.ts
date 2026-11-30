/**
 * D10.3 — Unified application hiring workflow offline tests.
 * STRICTLY_OFFLINE / NO_SIGNING / NO_LIVE_PAYMENT / NO_NETWORK / NO_OPENAI.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEMO_JSON_VALIDATION_INPUT } from "../src/adapters/agent402-json-validation.ts";
import { detectIntentKind } from "../src/hiring/capability-coordinator.ts";
import {
  APPLICATION_HIRE_TRANSITION_MATRIX,
  deriveApplicationHirePhase,
} from "../src/hiring/application-hire-lifecycle.ts";
import {
  assertHistoricalCannotAttachToHire,
  serializeApplicationHireView,
  startApplicationHire,
} from "../src/hiring/application-hiring-service.ts";
import {
  JAMBO_DOCUMENTED_SETTLEMENT_BLOCK,
  JAMBO_DOCUMENTED_SETTLEMENT_TX,
  JAMBO_HISTORICAL_AMOUNT_ATOMIC,
  prepareJamboFreshHireRequest,
} from "../src/hiring/jambo-hire-prep.ts";
import {
  buildDefaultJamboHandoff,
  buildOperatorExecutionHandoff,
} from "../src/hiring/operator-execution-handoff.ts";
import {
  getSuccessfulJamboHire,
  loadHistoricalExecutionEvidence,
} from "../src/marketplace/historical-execution.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import { createInactiveJamboExperimentalPermission } from "../src/payment/execution-prep/experimental-permission.ts";
import { pinExactEip3009Offer } from "../src/payment/x402-buyer/offer-pin.ts";

const DEMO_ADDRESS = "0x5932e2003d309d478Bc80F301faCc84e2BB2c605" as const;
const REPO = process.cwd();

describe("D10.3 application hire contract", () => {
  it("produces JSON-serializable ApplicationHireView for PGA", () => {
    const view = startApplicationHire(
      {
        text: `Get wallet facts for ${DEMO_ADDRESS}`,
        structuredInputs: { address: DEMO_ADDRESS },
      },
      { repoRoot: REPO },
    );
    expect(view.pathKind).toBe("pga-draft");
    expect(view.draftHire?.ok).toBe(true);
    expect(view.safety.activeApprovalCreated).toBe(false);
    expect(view.safety.paymentReady).toBe(false);
    expect(view.readiness.mainnetPaymentExecutable).toBe(false);
    const serialized = serializeApplicationHireView(view);
    expect(() => JSON.stringify(serialized)).not.toThrow();
    expect(serialized.safety).toMatchObject({
      liveGateOpen: false,
      optionBActive: false,
      paymentReady: false,
      openAiApiCalled: false,
    });
  });

  it("reuses Agent402 draft without duplicate prep when injected", () => {
    const first = startApplicationHire(
      {
        text: "Validate this JSON against my schema",
        structuredInputs: {
          data: DEMO_JSON_VALIDATION_INPUT.data,
          schema: DEMO_JSON_VALIDATION_INPUT.schema,
        },
      },
      { repoRoot: REPO },
    );
    expect(first.draftHire?.ok).toBe(true);
    const second = startApplicationHire(
      {
        text: "Validate this JSON against my schema",
        structuredInputs: {
          data: DEMO_JSON_VALIDATION_INPUT.data,
          schema: DEMO_JSON_VALIDATION_INPUT.schema,
        },
        injectedDraftHire: first.draftHire!,
      },
      { repoRoot: REPO },
    );
    expect(second.draftHire).toBe(first.draftHire);
    expect(second.pathKind).toBe("agent402-draft");
    expect(second.phase).toBe("AWAITING_HUMAN_APPROVAL");
  });
});

describe("D10.3 Jambo preparation bridge", () => {
  it("detects protocol-demo intent distinct from historical inspect", () => {
    expect(detectIntentKind("Inspect historical verified Jambo hire")).toBe(
      "historical-verified-hire-inspect",
    );
    expect(
      detectIntentKind("Prepare Jambo protocol-demo fresh hire request"),
    ).toBe("protocol-demo");
    expect(detectIntentKind("jambo")).toBe("historical-verified-hire-inspect");
  });

  it("prepares unauthorized Jambo fresh hire requiring fresh quote", () => {
    const prep = prepareJamboFreshHireRequest({
      repoRoot: REPO,
      userRequest: "Prepare Jambo protocol-demo fresh hire",
      includeFixtureQuote: false,
    });
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;
    expect(prep.authorized).toBe(false);
    expect(prep.activeApprovalCreated).toBe(false);
    expect(prep.paymentReady).toBe(false);
    expect(prep.freshQuoteRequired).toBe(true);
    expect(prep.freshQuoteAvailable).toBe(false);
    expect(prep.serviceOperation.operationLabel).toBe("GET /api/demo");
    expect(prep.historicalSettlementReference.attachesToThisHire).toBe(false);
    expect(prep.historicalSettlementReference.txHash).toBe(
      JAMBO_DOCUMENTED_SETTLEMENT_TX,
    );
    expect(prep.historicalSettlementReference.block).toBe(
      JAMBO_DOCUMENTED_SETTLEMENT_BLOCK,
    );
    expect(prep.historicalSettlementReference.amountAtomic).toBe(
      JAMBO_HISTORICAL_AMOUNT_ATOMIC,
    );
  });

  it("rejects fabricated Jambo analytics and network mismatch", () => {
    const analytics = prepareJamboFreshHireRequest({
      userRequest: "Hire Jambo for wallet analytics",
    });
    expect(analytics.ok).toBe(false);
    if (analytics.ok) return;
    expect(analytics.code).toBe("unsupported_analytics");

    const net = prepareJamboFreshHireRequest({
      userRequest: "Prepare Jambo protocol-demo",
      preferredNetwork: "eip155:1",
    });
    expect(net.ok).toBe(false);
    if (net.ok) return;
    expect(net.code).toBe("network_mismatch");
  });

  it("preserves wirePayTo/wireAsset casing from fixture challenge", () => {
    const fixture = JSON.parse(
      readFileSync(
        join(REPO, "tests/fixtures/d103/jambo-unpaid-challenge.json"),
        "utf8",
      ),
    ) as { accepts: Array<Record<string, unknown>> };
    const rawPayTo = String(fixture.accepts[0]!.payTo);
    const rawAsset = String(fixture.accepts[0]!.asset);

    const prep = prepareJamboFreshHireRequest({
      repoRoot: REPO,
      userRequest: "Prepare Jambo protocol-demo",
      includeFixtureQuote: true,
    });
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;
    expect(prep.pinnedOffer?.wirePayTo).toBe(rawPayTo);
    expect(prep.pinnedOffer?.wireAsset).toBe(rawAsset);

    const pinned = pinExactEip3009Offer({
      offer: fixture.accepts[0]!,
      resourceUrl: prep.serviceOperation.endpointUrl,
    });
    expect(pinned.wirePayTo).toBe(rawPayTo);
    expect(pinned.wireAsset).toBe(rawAsset);
    // Checksum may differ in casing from wire.
    expect(pinned.wirePayTo).not.toBe(pinned.payTo);
  });
});

describe("D10.3 historical evidence integration", () => {
  it("loads successful Jambo hire from tracked fixtures only", () => {
    const loaded = loadHistoricalExecutionEvidence(REPO);
    const jambo = getSuccessfulJamboHire(loaded);
    expect(jambo).not.toBeNull();
    expect(jambo!.attempt.createsPaymentAuthorization).toBe(false);
    expect(jambo!.attempt.consumed).toBe(true);
    expect(jambo!.classification).toBe("VERIFIED_EXTERNAL_HIRE");
  });

  it("refuses attaching historical settlement to PGA/Agent402 hires", () => {
    const view = startApplicationHire(
      {
        text: `Get wallet facts for ${DEMO_ADDRESS}`,
        structuredInputs: { address: DEMO_ADDRESS },
      },
      { repoRoot: REPO },
    );
    expect(view.historicalAttempt).toBeNull();
    expect(view.pathKind).toBe("pga-draft");

    const attach = assertHistoricalCannotAttachToHire({
      historicalProviderKey: "eip155:84532/jambo/368",
      hireProviderKey: view.selectedProviderKey!,
      historicalAttemptId: "hist-d93d-jambo-verified",
    });
    expect(attach.allowed).toBe(false);
  });

  it("surfaces historical inspect as COMPLETED_VERIFIED projection only", () => {
    const view = startApplicationHire(
      { text: "Inspect historical verified Jambo hire" },
      { repoRoot: REPO },
    );
    expect(view.pathKind).toBe("jambo-historical-inspect");
    expect(view.phase).toBe("COMPLETED_VERIFIED");
    expect(view.evidence.historical).toBe(true);
    expect(view.evidence.createsPaymentAuthorization).toBe(false);
    expect(view.safety.paymentReady).toBe(false);
  });
});

describe("D10.3 offline operator handoff", () => {
  it("default handoff is FRESH_QUOTE_REQUIRED and unauthorized", () => {
    const handoff = buildDefaultJamboHandoff({ repoRoot: REPO });
    expect(handoff.state).toBe("FRESH_QUOTE_REQUIRED");
    expect(handoff.authorized).toBe(false);
    expect(handoff.activeApprovalCreated).toBe(false);
    expect(handoff.approvalDisplayOnly).toBe(true);
    expect(handoff.newlyVerifiedLiveExecution).toBe(false);
    expect(handoff.liveGateOpen).toBe(CLOSED_LIVE_EXECUTION_GATE.open);
    expect(createInactiveJamboExperimentalPermission().active).toBe(false);
  });

  it("fixture quote handoff remains BLOCKED_LIVE_EXECUTION", () => {
    const prep = prepareJamboFreshHireRequest({
      repoRoot: REPO,
      includeFixtureQuote: true,
      userRequest: "Prepare Jambo protocol-demo",
    });
    const handoff = buildOperatorExecutionHandoff(prep);
    expect(handoff).not.toBeNull();
    expect(handoff!.state).toBe("BLOCKED_LIVE_EXECUTION");
    expect(handoff!.wirePayTo).toBe("0x2B7B74C4d8d3B4f6c6f5F01b0c2d9b0b2b2d8C3A");
    expect(handoff!.integrityFingerprint).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("D10.3 lifecycle and regression guards", () => {
  it("documents transition matrix and derives phases", () => {
    expect(APPLICATION_HIRE_TRANSITION_MATRIX.TASK_RECEIVED).toContain(
      "HIRE_DRAFTED",
    );
    const phase = deriveApplicationHirePhase({
      pathKind: "incomplete",
      coordinator: null,
      draftHire: null,
      jamboFreshPrep: null,
      historicalAttempt: null,
      operatorHandoff: null,
    });
    expect(phase.phase).toBe("INPUT_REQUIRED");
  });

  it("blocks budget and network rejection scenarios", () => {
    const budget = startApplicationHire(
      {
        text: `Get wallet facts for ${DEMO_ADDRESS}`,
        structuredInputs: { address: DEMO_ADDRESS },
        maxBudgetAtomic: "100",
      },
      { repoRoot: REPO },
    );
    expect(budget.phase).toBe("EXECUTION_BLOCKED");
    expect(budget.pathKind).toBe("rejection");

    const network = startApplicationHire(
      {
        text: "Prepare Jambo protocol-demo fresh hire",
        preferredNetwork: "eip155:1",
        requestJamboFreshHirePrep: true,
      },
      { repoRoot: REPO },
    );
    expect(network.phase).toBe("EXECUTION_BLOCKED");
  });

  it("missing inputs and unsupported intents stay non-executable", () => {
    const incomplete = startApplicationHire(
      { text: "Get wallet facts please" },
      { repoRoot: REPO },
    );
    expect(incomplete.phase).toBe("INPUT_REQUIRED");
    expect(incomplete.draftHire).toBeNull();

    const unsupported = startApplicationHire(
      { text: "Please run web research on liquid staking yields" },
      { repoRoot: REPO },
    );
    expect(["CANDIDATES_READY", "NO_SUPPORTED_PROVIDER"]).toContain(
      unsupported.phase,
    );
    expect(unsupported.draftHire).toBeNull();
    expect(unsupported.safety.paymentReady).toBe(false);
  });
});
