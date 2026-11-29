/**
 * D9.4-B — Capability matching + draft hire preparation demo.
 *
 * pnpm demo:capability-hire-prep
 * pnpm demo:capability-hire-prep -- --scenario all
 * pnpm demo:capability-hire-prep -- --scenario wallet-facts
 * pnpm demo:capability-hire-prep -- --scenario json-validation
 * pnpm demo:capability-hire-prep -- --scenario unintegrated
 * pnpm demo:capability-hire-prep -- --scenario incomplete
 * pnpm demo:capability-hire-prep -- --scenario jambo
 * pnpm demo:capability-hire-prep -- --live-unpaid   # optional bounded unpaid probes (no payment headers)
 *
 * NO_SIGNING / NO_PRIVATE_KEYS / NO_LIVE_PAYMENT / NO_PAYMENT-SIGNATURE
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  DEMO_JSON_VALIDATION_INPUT,
} from "../adapters/agent402-json-validation.ts";
import {
  coordinateCapabilityRequest,
  createDay9CapabilityRegistry,
} from "../hiring/capability-coordinator.ts";
import {
  DRAFT_HIRE_LABEL,
  prepareJsonValidationDraftHire,
  prepareUnavailableDraftForUnintegrated,
  prepareWalletFactsDraftHire,
} from "../hiring/draft-hire-proposal.ts";
import {
  buildDay9ProviderCatalog,
  formatDay9CatalogOverview,
} from "../marketplace/day9-provider-catalog.ts";
import {
  getSuccessfulJamboHire,
  loadHistoricalExecutionEvidence,
} from "../marketplace/historical-execution.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../payment/execution-prep/execution-gate.ts";
import { createInactiveJamboExperimentalPermission } from "../payment/execution-prep/experimental-permission.ts";

const DEMO_WALLET = "0x5932e2003d309d478Bc80F301faCc84e2BB2c605" as const;

function parseArgs(argv: string[]): {
  scenario: string;
  liveUnpaid: boolean;
  json: boolean;
} {
  let scenario = "all";
  let liveUnpaid = false;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--scenario") {
      scenario = argv[++i] ?? "all";
    } else if (a.startsWith("--scenario=")) {
      scenario = a.slice("--scenario=".length);
    } else if (a === "--live-unpaid") {
      liveUnpaid = true;
    } else if (a === "--json") {
      json = true;
    }
  }
  return { scenario, liveUnpaid, json };
}

function section(title: string): void {
  console.log("");
  console.log(`=== ${title} ===`);
}

async function optionalUnpaidProbe(kind: "pga" | "agent402"): Promise<unknown> {
  // Dynamic import keeps the default demo offline.
  const { secureHttpsExchange } = await import("../erc8004/secure-https.ts");
  if (kind === "pga") {
    const url = `https://audit-site-web.pga-agent.fr/api/base-wallet-facts?address=${DEMO_WALLET}`;
    const exchange = await secureHttpsExchange(url, {
      method: "GET",
      timeoutMs: 8_000,
      maxBytes: 256_000,
      accept: "application/json",
    });
    return {
      kind: "pga-unpaid",
      status: exchange.statusCode,
      hasPaymentRequiredHeader: Boolean(
        exchange.headers["payment-required"] ??
          exchange.headers["PAYMENT-REQUIRED"],
      ),
      bodyPreview: exchange.body.toString("utf8").slice(0, 500),
      paymentHeadersSent: false,
      note: "BOUNDED UNPAID PROBE — no PAYMENT-SIGNATURE",
    };
  }
  const exchange = await secureHttpsExchange(
    "https://agent402.tools/api/json-validate",
    {
      method: "POST",
      timeoutMs: 8_000,
      maxBytes: 256_000,
      accept: "application/json",
      contentType: "application/json",
      body: JSON.stringify(DEMO_JSON_VALIDATION_INPUT),
    },
  );
  return {
    kind: "agent402-unpaid",
    status: exchange.statusCode,
    hasPaymentRequiredHeader: Boolean(
      exchange.headers["payment-required"] ??
        exchange.headers["PAYMENT-REQUIRED"],
    ),
    bodyPreview: exchange.body.toString("utf8").slice(0, 500),
    paymentHeadersSent: false,
    note: "BOUNDED UNPAID PROBE — no PAYMENT-SIGNATURE",
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = process.cwd();
  const lines: string[] = [];
  const evidence: Record<string, unknown> = {
    label: DRAFT_HIRE_LABEL,
    mode: "NO_SIGNING / NO_LIVE_PAYMENT / NO_PRIVATE_KEYS",
    liveGateOpen: CLOSED_LIVE_EXECUTION_GATE.open,
    optionBActive: createInactiveJamboExperimentalPermission().active,
  };

  console.log("AgentHire D9.4-B — Capability Matching & Draft Hire Prep");
  console.log(DRAFT_HIRE_LABEL);
  console.log(
    `gate.open=${CLOSED_LIVE_EXECUTION_GATE.open} optionB.active=${createInactiveJamboExperimentalPermission().active}`,
  );

  const registry = createDay9CapabilityRegistry();
  console.log(
    `adapters registered: ${registry.list().map((e) => e.meta.adapterId).join(", ")}`,
  );

  const catalog = buildDay9ProviderCatalog({ repoRoot });
  if (args.scenario === "all" || args.scenario === "catalog") {
    section("Day 9 catalog overview");
    console.log(formatDay9CatalogOverview(catalog));
    evidence.catalogCounts = catalog.counts;
  }

  if (args.scenario === "all" || args.scenario === "wallet-facts") {
    section("Scenario 1 — Wallet facts");
    const text =
      "Show me the facts and balances of this Base wallet.";
    const draft = prepareWalletFactsDraftHire({
      userRequest: text,
      input: { address: DEMO_WALLET, network: "eip155:8453" },
      repoRoot,
    });
    console.log(`request: ${text}`);
    console.log(`address: ${DEMO_WALLET}`);
    if (draft.ok) {
      console.log(`intent: ${draft.coordinator.detectedIntent}`);
      console.log(`capability: ${draft.detectedCapabilityId}`);
      console.log(
        `provider: ${draft.selectedProviderKey} (${draft.registeredIdentity.agentId})`,
      );
      const reqUrl =
        "requestUrl" in draft.constructedRequest
          ? draft.constructedRequest.requestUrl
          : draft.serviceOperation.endpointUrl;
      console.log(
        `request: ${draft.serviceOperation.method} ${reqUrl}`,
      );
      console.log(
        `quote: ${draft.selectedOffer.amountAtomic} atomic on ${draft.selectedOffer.network} (${draft.quoteSource})`,
      );
      console.log(`label: ${draft.label}`);
      console.log(`activeApprovalCreated: ${draft.activeApprovalCreated}`);
      console.log(`blockers: ${draft.authorizationBlockers.join(", ")}`);
      evidence.scenarioWalletFacts = {
        ok: true,
        capability: draft.detectedCapabilityId,
        provider: draft.selectedProviderKey,
        requestDigest: draft.requestDigest,
        quoteSource: draft.quoteSource,
        amountAtomic: draft.selectedOffer.amountAtomic,
        network: draft.selectedOffer.network,
        activeApprovalCreated: false,
      };
    } else {
      console.log(`FAIL: ${draft.code} ${draft.message}`);
      evidence.scenarioWalletFacts = { ok: false, code: draft.code };
    }
  }

  if (args.scenario === "all" || args.scenario === "json-validation") {
    section("Scenario 2 — JSON validation");
    const text =
      "Validate this JSON object against the supplied JSON schema.";
    const draft = prepareJsonValidationDraftHire({
      userRequest: text,
      input: DEMO_JSON_VALIDATION_INPUT,
      repoRoot,
    });
    console.log(`request: ${text}`);
    if (draft.ok) {
      console.log(`intent: ${draft.coordinator.detectedIntent}`);
      console.log(`capability: ${draft.detectedCapabilityId}`);
      console.log(
        `provider: ${draft.selectedProviderKey} (${draft.registeredIdentity.agentId})`,
      );
      console.log(
        `request: ${draft.serviceOperation.method} ${draft.serviceOperation.endpointUrl}`,
      );
      console.log(
        `quote: ${draft.selectedOffer.amountAtomic} atomic on ${draft.selectedOffer.network} scheme=${draft.selectedOffer.scheme}`,
      );
      console.log(`selection: ${draft.selectedOffer.selectionReason}`);
      console.log(`label: ${draft.label}`);
      console.log(`activeApprovalCreated: ${draft.activeApprovalCreated}`);
      evidence.scenarioJsonValidation = {
        ok: true,
        capability: draft.detectedCapabilityId,
        provider: draft.selectedProviderKey,
        requestDigest: draft.requestDigest,
        quoteSource: draft.quoteSource,
        amountAtomic: draft.selectedOffer.amountAtomic,
        network: draft.selectedOffer.network,
        scheme: draft.selectedOffer.scheme,
        activeApprovalCreated: false,
      };
    } else {
      console.log(`FAIL: ${draft.code} ${draft.message}`);
      evidence.scenarioJsonValidation = { ok: false, code: draft.code };
    }
  }

  if (args.scenario === "all" || args.scenario === "unintegrated") {
    section("Scenario 3 — Discoverable but unintegrated");
    const text = "Analyze this smart contract for security risks.";
    const coord = coordinateCapabilityRequest({ text }, { repoRoot });
    const failure = prepareUnavailableDraftForUnintegrated(coord);
    console.log(`request: ${text}`);
    console.log(`intent: ${coord.detectedIntent}`);
    console.log(`state: ${coord.requestState}`);
    console.log(
      `providers: ${coord.relevantProviders.map((p) => `${p.displayName}#${p.agentId}`).join(", ") || "(none)"}`,
    );
    for (const p of coord.relevantProviders) {
      console.log(
        `  - ${p.displayName}: adapterImplemented=${p.adapterImplemented}; ${p.matchReason}`,
      );
    }
    console.log(`hire prep: ${failure.message}`);
    evidence.scenarioUnintegrated = {
      intent: coord.detectedIntent,
      state: coord.requestState,
      providers: coord.relevantProviders.map((p) => ({
        agentId: p.agentId,
        adapterImplemented: p.adapterImplemented,
      })),
      activeApprovalCreated: false,
    };
  }

  if (args.scenario === "all" || args.scenario === "incomplete") {
    section("Scenario 4 — Incomplete / unknown");
    const incomplete = coordinateCapabilityRequest(
      { text: "Show me the facts and balances of this Base wallet." },
      { repoRoot },
    );
    console.log(`incomplete request (no address)`);
    console.log(`intent: ${incomplete.detectedIntent}`);
    console.log(`state: ${incomplete.requestState}`);
    console.log(
      `missing: ${incomplete.missingRequiredInputs.join(", ") || "(none)"}`,
    );
    console.log(
      `hirePreparationSupported: ${incomplete.hirePreparationSupported}`,
    );

    const unknown = coordinateCapabilityRequest(
      { text: "Teleport my coffee order to Mars via quantum fax." },
      { repoRoot },
    );
    console.log(`unknown request`);
    console.log(`intent: ${unknown.detectedIntent}`);
    console.log(`state: ${unknown.requestState}`);
    console.log(
      `providers selected: ${unknown.relevantProviders.length} (must be 0)`,
    );
    evidence.scenarioIncomplete = {
      incompleteState: incomplete.requestState,
      missing: incomplete.missingRequiredInputs,
      unknownState: unknown.requestState,
      unknownProviders: unknown.relevantProviders.length,
    };
  }

  if (args.scenario === "all" || args.scenario === "jambo") {
    section("Scenario 5 — Historical verified external hire");
    const historical = loadHistoricalExecutionEvidence(repoRoot);
    const jambo = getSuccessfulJamboHire(historical);
    console.log(
      jambo
        ? `Jambo attempt ${jambo.attempt.attemptId} classification=${jambo.classification}`
        : "Jambo historical hire not found",
    );
    if (jambo) {
      console.log(
        `tx: ${String((jambo.settlement as { txHash?: string }).txHash ?? "n/a")}`,
      );
      console.log(`consumed: ${jambo.attempt.consumed}`);
      console.log(
        `createsPaymentAuthorization: ${jambo.attempt.createsPaymentAuthorization}`,
      );
    }
    evidence.scenarioJambo = {
      found: jambo != null,
      classification: jambo?.classification ?? null,
      consumed: jambo?.attempt.consumed ?? null,
      createsPaymentAuthorization: false,
    };
  }

  if (args.liveUnpaid) {
    section("Optional bounded unpaid probes");
    try {
      const pga = await optionalUnpaidProbe("pga");
      console.log(JSON.stringify(pga, null, 2));
      evidence.liveUnpaidPga = pga;
    } catch (err) {
      console.log(`PGA unpaid probe failed: ${String(err)}`);
      evidence.liveUnpaidPga = { error: String(err) };
    }
    try {
      const a402 = await optionalUnpaidProbe("agent402");
      console.log(JSON.stringify(a402, null, 2));
      evidence.liveUnpaidAgent402 = a402;
    } catch (err) {
      console.log(`Agent402 unpaid probe failed: ${String(err)}`);
      evidence.liveUnpaidAgent402 = { error: String(err) };
    }
  }

  const outDir = join(repoRoot, "docs/day9/evidence/d94b");
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, "d94b-demo-capability-hire-prep.json");
  writeFileSync(outPath, JSON.stringify(evidence, null, 2) + "\n");
  console.log("");
  console.log(`evidence written: ${outPath}`);
  if (args.json) {
    console.log(JSON.stringify(evidence, null, 2));
  }
  void lines;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
