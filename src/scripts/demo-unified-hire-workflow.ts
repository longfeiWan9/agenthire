/**
 * D10.3 — Offline unified application hiring workflow demo.
 *
 * pnpm demo:unified-hire-workflow
 * pnpm demo:unified-hire-workflow -- --scenario all
 * pnpm demo:unified-hire-workflow -- --json
 *
 * Eight scenario classes:
 *   1. agent402-semantic (scripted / deterministic)
 *   2. pga-wallet-facts
 *   3. jambo-historical
 *   4. jambo-fresh-hire-prep
 *   5. jambo-quote-handoff-fixture
 *   6. missing-unsupported-inputs
 *   7. budget-network-rejection
 *   8. approval-historical-proof-bypass
 *
 * OFFLINE_ONLY — never emits REAL_OPENAI_INVOCATION.
 * NO_SIGNING / NO_PAYMENT / NO_PROVIDER_IO / NO_RPC
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertHistoricalCannotAttachToHire,
  serializeApplicationHireView,
  startApplicationHire,
} from "../hiring/application-hiring-service.ts";
import type { ApplicationHireView } from "../hiring/application-hire-types.ts";
import { DEMO_JSON_VALIDATION_INPUT } from "../adapters/agent402-json-validation.ts";
import { createOfflineDemoTransport, runLlmCoordinator } from "../hiring/llm/index.ts";

const DEMO_ADDRESS = "0x5932e2003d309d478Bc80F301faCc84e2BB2c605" as const;

type ScenarioId =
  | "all"
  | "agent402-semantic"
  | "pga-wallet-facts"
  | "jambo-historical"
  | "jambo-fresh-hire-prep"
  | "jambo-quote-handoff-fixture"
  | "missing-unsupported-inputs"
  | "budget-network-rejection"
  | "approval-historical-proof-bypass";

function parseArgs(argv: string[]): { scenario: ScenarioId; json: boolean } {
  let scenario: ScenarioId = "all";
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--scenario") scenario = (argv[++i] ?? "all") as ScenarioId;
    else if (a.startsWith("--scenario="))
      scenario = a.slice("--scenario=".length) as ScenarioId;
    else if (a === "--json") json = true;
  }
  return { scenario, json };
}

function section(title: string): void {
  console.log("");
  console.log(`=== ${title} ===`);
}

function summarize(view: ApplicationHireView): Record<string, unknown> {
  return {
    applicationHireId: view.applicationHireId,
    pathKind: view.pathKind,
    phase: view.phase,
    phaseReason: view.phaseReason,
    detectedIntent: view.detectedIntent,
    detectedCapabilityId: view.detectedCapabilityId,
    selectedProviderKey: view.selectedProviderKey,
    registrationNetwork: view.registrationNetwork,
    draftHireOk: view.draftHire?.ok ?? null,
    activeApprovalCreated: view.safety.activeApprovalCreated,
    paymentReady: view.safety.paymentReady,
    liveGateOpen: view.safety.liveGateOpen,
    optionBActive: view.safety.optionBActive,
    openAiApiCalled: view.safety.openAiApiCalled,
    jamboFreshPrepOk: view.jamboFreshPrep?.ok ?? null,
    freshQuoteRequired:
      view.jamboFreshPrep?.ok === true
        ? view.jamboFreshPrep.freshQuoteRequired
        : null,
    handoffState: view.operatorHandoff?.state ?? null,
    historicalClassification: view.historicalAttempt?.classification ?? null,
    evidenceKind: view.evidence.kind,
    readinessBlockers: view.readiness.blockers.slice(0, 8),
  };
}

async function runScenario(
  id: Exclude<ScenarioId, "all">,
  repoRoot: string,
): Promise<{ id: string; view: ApplicationHireView; extra?: unknown }> {
  switch (id) {
    case "agent402-semantic": {
      // Reuse scripted LLM coordinator result — zero OpenAI calls.
      const llm = await runLlmCoordinator(
        {
          text: "Validate this JSON against my schema",
          structuredInputs: {
            data: DEMO_JSON_VALIDATION_INPUT.data,
            schema: DEMO_JSON_VALIDATION_INPUT.schema,
          },
        },
        {
          repoRoot,
          transport: createOfflineDemoTransport("json-validation"),
          allowLiveOpenAi: false,
        },
      );
      const view = startApplicationHire(
        {
          text: "Validate this JSON against my schema",
          structuredInputs: {
            data: DEMO_JSON_VALIDATION_INPUT.data,
            schema: DEMO_JSON_VALIDATION_INPUT.schema,
          },
          injectedLlmResult: llm,
        },
        { repoRoot },
      );
      return { id, view };
    }
    case "pga-wallet-facts": {
      const view = startApplicationHire(
        {
          text: `Get wallet facts for ${DEMO_ADDRESS}`,
          structuredInputs: { address: DEMO_ADDRESS, network: "eip155:8453" },
        },
        { repoRoot },
      );
      return { id, view };
    }
    case "jambo-historical": {
      const view = startApplicationHire(
        { text: "Inspect historical verified Jambo hire" },
        { repoRoot },
      );
      return { id, view };
    }
    case "jambo-fresh-hire-prep": {
      const view = startApplicationHire(
        {
          text: "Prepare Jambo protocol-demo fresh hire request",
          requestJamboFreshHirePrep: true,
        },
        { repoRoot, includeFixtureQuoteHandoff: false },
      );
      return { id, view };
    }
    case "jambo-quote-handoff-fixture": {
      const view = startApplicationHire(
        {
          text: "Prepare Jambo protocol-demo fresh hire with fixture quote",
          requestJamboFreshHirePrep: true,
        },
        { repoRoot, includeFixtureQuoteHandoff: true },
      );
      return { id, view };
    }
    case "missing-unsupported-inputs": {
      const incomplete = startApplicationHire(
        { text: "Get wallet facts for my address" },
        { repoRoot },
      );
      const unsupported = startApplicationHire(
        { text: "Please run web research on liquid staking yields" },
        { repoRoot },
      );
      return {
        id,
        view: incomplete,
        extra: {
          incomplete: summarize(incomplete),
          unsupported: summarize(unsupported),
        },
      };
    }
    case "budget-network-rejection": {
      const budget = startApplicationHire(
        {
          text: `Get wallet facts for ${DEMO_ADDRESS}`,
          structuredInputs: { address: DEMO_ADDRESS },
          maxBudgetAtomic: "100",
        },
        { repoRoot },
      );
      const network = startApplicationHire(
        {
          text: "Prepare Jambo protocol-demo fresh hire",
          requestJamboFreshHirePrep: true,
          preferredNetwork: "eip155:1",
        },
        { repoRoot },
      );
      return {
        id,
        view: budget,
        extra: {
          budget: summarize(budget),
          network: summarize(network),
        },
      };
    }
    case "approval-historical-proof-bypass": {
      const draft = startApplicationHire(
        {
          text: `Get wallet facts for ${DEMO_ADDRESS}`,
          structuredInputs: { address: DEMO_ADDRESS },
        },
        { repoRoot },
      );
      const historical = startApplicationHire(
        { text: "Inspect historical verified Jambo hire" },
        { repoRoot },
      );
      const attach = assertHistoricalCannotAttachToHire({
        historicalProviderKey:
          historical.historicalAttempt?.provider.providerKey ??
          "eip155:84532/jambo/368",
        hireProviderKey:
          draft.selectedProviderKey ?? "eip155:8453/pga-agent/97015",
        historicalAttemptId:
          historical.historicalAttempt?.attempt.attemptId ?? "unknown",
      });
      const bypassAttempt = {
        triedReuseHistoricalApproval: true,
        activeApprovalCreated: draft.safety.activeApprovalCreated,
        historicalCreatesAuthorization:
          historical.historicalAttempt?.attempt.createsPaymentAuthorization ??
          null,
        attachBlocked: attach,
        paymentReady: false,
        note: "Approval/historical-proof bypass refused",
      };
      return { id, view: draft, extra: bypassAttempt };
    }
    default: {
      const _exhaustive: never = id;
      throw new Error(`unknown scenario ${_exhaustive}`);
    }
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = process.cwd();
  const scenarios: Exclude<ScenarioId, "all">[] =
    args.scenario === "all"
      ? [
          "agent402-semantic",
          "pga-wallet-facts",
          "jambo-historical",
          "jambo-fresh-hire-prep",
          "jambo-quote-handoff-fixture",
          "missing-unsupported-inputs",
          "budget-network-rejection",
          "approval-historical-proof-bypass",
        ]
      : [args.scenario];

  console.log("D10.3 unified application hiring workflow");
  console.log("MODE=APPLICATION_INTEGRATION / OFFLINE_ONLY");
  console.log("TRANSPORT=DETERMINISTIC_OR_SCRIPTED (no REAL_OPENAI_INVOCATION)");
  console.log(`scenarios=${scenarios.join(",")}`);

  const results: Record<string, unknown>[] = [];

  for (const id of scenarios) {
    section(id);
    const result = await runScenario(id, repoRoot);
    const summary = summarize(result.view);
    console.log(JSON.stringify(summary, null, 2));
    if (result.extra) {
      console.log("extra:", JSON.stringify(result.extra, null, 2));
    }
    if (args.json) {
      results.push({
        scenario: id,
        summary,
        extra: result.extra ?? null,
        view: serializeApplicationHireView(result.view),
      });
    }
    // Safety assertions for demo output
    if (result.view.safety.openAiApiCalled) {
      throw new Error("REAL_OPENAI_INVOCATION must never appear in offline demo");
    }
    if (result.view.safety.paymentReady || result.view.safety.liveGateOpen) {
      throw new Error("paymentReady/liveGate must remain false");
    }
    if (result.view.safety.activeApprovalCreated) {
      throw new Error("activeApprovalCreated must remain false");
    }
  }

  const outDir = join(repoRoot, "docs/day10/evidence/d103");
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, "demo-unified-hire-workflow.json");
  writeFileSync(
    outPath,
    JSON.stringify(
      {
        label: "D10.3 OFFLINE unified-hire-workflow",
        realOpenAiInvocation: false,
        scenarios: args.json
          ? results
          : scenarios.map((s) => ({ scenario: s, ran: true })),
        safety: {
          liveGateOpen: false,
          optionBActive: false,
          paymentReady: false,
          activeApprovalCreated: false,
        },
      },
      null,
      2,
    ),
  );
  console.log("");
  console.log(`evidence written: ${outPath}`);
  console.log("PASS — offline unified hire workflow demo complete");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
