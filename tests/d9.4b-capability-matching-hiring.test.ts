/**
 * D9.4-B — Capability matching + hiring workflow offline tests.
 * STRICTLY_OFFLINE / NO_SIGNING / NO_LIVE_PAYMENT / NO_NETWORK.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  agent402JsonValidationAdapter,
  buildOfflineJsonValidationFixtureResponse,
  classifyJsonValidationServiceResult,
  constructJsonValidationRequest,
  DEMO_JSON_VALIDATION_INPUT,
  DEMO_JSON_VALIDATION_INVALID_INSTANCE,
  JSON_VALIDATION_TASK_ID,
  validateJsonValidationInput,
  validateJsonValidationOutput,
} from "../src/adapters/agent402-json-validation.ts";
import {
  buildOfflineWalletFactsFixtureResponse,
  constructWalletFactsRequest,
  pgaWalletFactsAdapter,
  WALLET_FACTS_TASK_ID,
  validateWalletFactsInput,
  validateWalletFactsOutput,
} from "../src/adapters/pga-wallet-facts.ts";
import {
  coordinateCapabilityRequest,
  createDay9CapabilityRegistry,
  detectIntentKind,
} from "../src/hiring/capability-coordinator.ts";
import {
  DRAFT_HIRE_LABEL,
  prepareJsonValidationDraftHire,
  prepareUnavailableDraftForUnintegrated,
  prepareWalletFactsDraftHire,
  selectPreferredExactOffer,
} from "../src/hiring/draft-hire-proposal.ts";
import { buildDay9ProviderCatalog } from "../src/marketplace/day9-provider-catalog.ts";
import {
  getSuccessfulJamboHire,
  loadHistoricalExecutionEvidence,
} from "../src/marketplace/historical-execution.ts";
import { parseHttp402Challenge } from "../src/x402/challenge-parser.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import { createInactiveJamboExperimentalPermission } from "../src/payment/execution-prep/experimental-permission.ts";

const DEMO_ADDRESS = "0x5932e2003d309d478Bc80F301faCc84e2BB2c605" as const;

describe("D9.4-B wallet-facts@1.0 adapter", () => {
  it("constructs documented GET request for valid address", () => {
    const input = validateWalletFactsInput({
      address: DEMO_ADDRESS,
      network: "eip155:8453",
    });
    expect(input.ok).toBe(true);
    if (!input.ok) return;
    const req = constructWalletFactsRequest(input.value);
    expect(req.method).toBe("GET");
    expect(req.path).toBe("/api/base-wallet-facts");
    expect(req.operationId).toBe("getBaseWalletFacts");
    expect(req.requestUrl).toContain(`address=${encodeURIComponent(DEMO_ADDRESS)}`);
    expect(req.query.address).toBe(DEMO_ADDRESS);
  });

  it("rejects invalid address and unsupported network", () => {
    expect(validateWalletFactsInput({ address: "not-an-address" }).ok).toBe(
      false,
    );
    expect(
      validateWalletFactsInput({
        address: DEMO_ADDRESS,
        network: "eip155:1",
      }).ok,
    ).toBe(false);
  });

  it("rejects activity-summary blockRange/metrics inputs", () => {
    const result = validateWalletFactsInput({
      address: DEMO_ADDRESS,
      fromBlock: 1,
      toBlock: 100,
      metrics: ["txCount"],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("activitySummaryRejected");
  });

  it("validates offline fixture response against documented required fields", () => {
    const fixture = buildOfflineWalletFactsFixtureResponse({
      address: DEMO_ADDRESS,
    });
    const validated = validateWalletFactsOutput(fixture);
    expect(validated.ok).toBe(true);
  });

  it("is registered distinctly from wallet-activity-summary", () => {
    expect(pgaWalletFactsAdapter.meta.taskType).toBe("wallet-facts");
    expect(WALLET_FACTS_TASK_ID).toBe("wallet-facts@1.0");
    expect(pgaWalletFactsAdapter.executionAuthorization.approvedForNetworkExecution).toBe(
      false,
    );
  });
});

describe("D9.4-B json-validation@1.0 adapter", () => {
  it("constructs documented POST request", () => {
    const input = validateJsonValidationInput(DEMO_JSON_VALIDATION_INPUT);
    expect(input.ok).toBe(true);
    if (!input.ok) return;
    const req = constructJsonValidationRequest(input.value);
    expect(req.method).toBe("POST");
    expect(req.endpointUrl).toBe("https://agent402.tools/api/json-validate");
    expect(req.contentType).toBe("application/json");
    expect(req.body).toEqual(DEMO_JSON_VALIDATION_INPUT);
  });

  it("rejects missing required fields", () => {
    expect(validateJsonValidationInput({ data: { a: 1 } }).ok).toBe(false);
    expect(validateJsonValidationInput({ schema: { type: "object" } }).ok).toBe(
      false,
    );
  });

  it("distinguishes schema-invalid instance from invocation failure", () => {
    const validOut = buildOfflineJsonValidationFixtureResponse({ valid: true });
    const invalidOut = buildOfflineJsonValidationFixtureResponse({
      valid: false,
      errors: [{ path: "/name", message: "must be string" }],
    });
    expect(validateJsonValidationOutput(validOut).ok).toBe(true);
    expect(validateJsonValidationOutput(invalidOut).ok).toBe(true);
    const classified = classifyJsonValidationServiceResult(invalidOut);
    expect(classified.kind).toBe("serviceResult");
    if (classified.kind === "serviceResult") {
      expect(classified.valid).toBe(false);
    }
    const broken = classifyJsonValidationServiceResult({ oops: true });
    expect(broken.kind).toBe("invocationFailure");
  });

  it("accepts invalid-instance demo input as valid request construction", () => {
    const input = validateJsonValidationInput(
      DEMO_JSON_VALIDATION_INVALID_INSTANCE,
    );
    expect(input.ok).toBe(true);
    expect(JSON_VALIDATION_TASK_ID).toBe("json-validation@1.0");
    expect(
      agent402JsonValidationAdapter.executionAuthorization
        .approvedForNetworkExecution,
    ).toBe(false);
  });
});

describe("D9.4-B deterministic coordinator", () => {
  it("maps wallet-facts and json-validation to distinct capabilities/providers", () => {
    expect(
      detectIntentKind("Show me the facts and balances of this Base wallet."),
    ).toBe("wallet-facts");
    expect(
      detectIntentKind(
        "Validate this JSON object against the supplied JSON schema.",
      ),
    ).toBe("json-validation");

    const wallet = coordinateCapabilityRequest({
      text: "Show me the facts and balances of this Base wallet.",
      structuredInputs: { address: DEMO_ADDRESS },
    });
    expect(wallet.routingKind).toBe("deterministic");
    expect(wallet.detectedIntent).toBe("wallet-facts");
    expect(wallet.requestState).toBe("ready");
    expect(wallet.relevantProviders.some((p) => p.agentId === "97015")).toBe(
      true,
    );
    expect(wallet.adapterAvailable).toBe(true);

    const json = coordinateCapabilityRequest({
      text: "Validate this JSON object against the supplied JSON schema.",
      structuredInputs: {
        data: DEMO_JSON_VALIDATION_INPUT.data,
        schema: DEMO_JSON_VALIDATION_INPUT.schema,
      },
    });
    expect(json.detectedIntent).toBe("json-validation");
    expect(json.relevantProviders.some((p) => p.agentId === "94639")).toBe(
      true,
    );
    expect(json.detectedCapabilityId).not.toBe(wallet.detectedCapabilityId);
  });

  it("does not fabricate missing inputs", () => {
    const incomplete = coordinateCapabilityRequest({
      text: "Show me the facts and balances of this Base wallet.",
    });
    expect(incomplete.requestState).toBe("incomplete");
    expect(incomplete.missingRequiredInputs).toContain("address");
    expect(incomplete.hirePreparationSupported).toBe(false);
  });

  it("keeps unintegrated security providers discoverable without execution", () => {
    const result = coordinateCapabilityRequest({
      text: "Analyze this smart contract for security risks.",
    });
    expect(result.requestState).toBe("unintegrated");
    expect(result.relevantProviders.length).toBeGreaterThan(0);
    expect(
      result.relevantProviders.every((p) => p.adapterImplemented === false),
    ).toBe(true);
    expect(result.hirePreparationSupported).toBe(false);
    const failure = prepareUnavailableDraftForUnintegrated(result);
    expect(failure.ok).toBe(false);
    expect(failure.activeApprovalCreated).toBe(false);
  });

  it("does not silently route unknown tasks to wallet providers", () => {
    const unknown = coordinateCapabilityRequest({
      text: "Teleport my coffee order to Mars via quantum fax.",
    });
    expect(unknown.detectedIntent).toBe("unknown");
    expect(unknown.relevantProviders).toEqual([]);
    expect(unknown.requestState).toBe("unsupported");
  });

  it("registers day9 adapters in shared registry", () => {
    const registry = createDay9CapabilityRegistry();
    expect(
      registry.resolve({ by: "task", taskType: "wallet-facts", taskVersion: "1.0" })
        .ok,
    ).toBe(true);
    expect(
      registry.resolve({
        by: "task",
        taskType: "json-validation",
        taskVersion: "1.0",
      }).ok,
    ).toBe(true);
  });
});

describe("D9.4-B quote + draft hire preparation", () => {
  it("prepares wallet-facts draft hire from historical challenge without approval", () => {
    const draft = prepareWalletFactsDraftHire({
      userRequest: "Show me the facts and balances of this Base wallet.",
      input: { address: DEMO_ADDRESS },
    });
    expect(draft.ok).toBe(true);
    if (!draft.ok) return;
    expect(draft.label).toBe(DRAFT_HIRE_LABEL);
    expect(draft.activeApprovalCreated).toBe(false);
    expect(draft.quoteSource).toBe("historical-challenge-fixture");
    expect(draft.selectedOffer.amountAtomic).toBe("7000");
    expect(draft.selectedOffer.network).toBe("eip155:8453");
    expect(draft.quote.notes.some((n) => /historical-challenge-fixture/.test(n))).toBe(
      true,
    );
    expect(draft.safety.signingPerformed).toBe(false);
    expect(draft.safety.paymentHeaderAttached).toBe(false);
    expect(draft.hireJob.flags.approvedForNetworkExecution).toBe(false);
  });

  it("pins Agent402 Base Mainnet exact offer among multiple accepts", () => {
    const body = JSON.parse(
      readFileSync(
        join(
          process.cwd(),
          "tests/fixtures/d94b/agent402-jsonvalidate-historical-challenge.json",
        ),
        "utf8",
      ),
    ) as unknown;
    const parsed = parseHttp402Challenge({
      fixtureKind: "captured",
      httpStatus: 402,
      headers: { "content-type": "application/json" },
      body,
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.challenge.accepts.length).toBeGreaterThan(1);
    const selected = selectPreferredExactOffer(parsed.challenge.accepts);
    expect(selected.offer).toBeTruthy();
    expect(selected.offer!.network).toBe("eip155:8453");
    expect(selected.offer!.scheme).toBe("exact");
    expect(selected.offer!.amount).toBe("1000");
    expect(selected.offer!.extraKeys.includes("verifyingContract")).toBe(false);

    const draft = prepareJsonValidationDraftHire({
      userRequest:
        "Validate this JSON object against the supplied JSON schema.",
      input: DEMO_JSON_VALIDATION_INPUT,
    });
    expect(draft.ok).toBe(true);
    if (!draft.ok) return;
    expect(draft.selectedOffer.network).toBe("eip155:8453");
    expect(draft.selectedOffer.scheme).toBe("exact");
    expect(draft.selectedOffer.amountAtomic).toBe("1000");
    expect(draft.activeApprovalCreated).toBe(false);
    expect(draft.quoteSource).toBe("historical-challenge-fixture");
  });

  it("preserves historical Jambo evidence and closed gate", () => {
    const historical = loadHistoricalExecutionEvidence(process.cwd());
    const jambo = getSuccessfulJamboHire(historical);
    expect(jambo).toBeTruthy();
    expect(jambo!.classification).toBe("VERIFIED_EXTERNAL_HIRE");
    expect(jambo!.attempt.consumed).toBe(true);
    expect(jambo!.attempt.createsPaymentAuthorization).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(createInactiveJamboExperimentalPermission().active).toBe(false);

    const catalog = buildDay9ProviderCatalog();
    const pga = catalog.providers.find((p) => p.agentId === "97015");
    const agent402 = catalog.providers.find((p) => p.agentId === "94639");
    expect(pga?.adapterImplemented).toBe(true);
    expect(agent402?.adapterImplemented).toBe(true);
    expect(pga?.historicalVerifiedHire).toBe(false);
    expect(agent402?.historicalVerifiedHire).toBe(false);
    expect(pga?.currentExecutionEligibility.paymentReady).toBe(false);
    expect(
      historical.document.attempts.every((a) => a.attempt.consumed),
    ).toBe(true);
  });

  it("keeps unknown capabilities visible in general discovery", () => {
    const catalog = buildDay9ProviderCatalog();
    const unmapped = catalog.providers.filter(
      (p) =>
        p.rawCapabilityMetadata.length > 0 &&
        (p.capabilityIntegration.includes("unmapped") ||
          !p.adapterImplemented),
    );
    expect(unmapped.length).toBeGreaterThan(0);
    // Discovery is not restricted to wallet-only.
    expect(
      catalog.providers.some(
        (p) => p.serviceCategory === "smart-contract-security",
      ),
    ).toBe(true);
  });
});
