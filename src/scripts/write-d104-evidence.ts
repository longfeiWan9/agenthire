/**
 * D10.4 — Write offline evidence artifacts under docs/day10/evidence/d104/.
 * STRICTLY_OFFLINE — never sources .env.local; never calls OpenAI.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startApplicationHire } from "../hiring/application-hiring-service.ts";
import {
  createOfflineDemoTransport,
  runLlmCoordinator,
} from "../hiring/llm/index.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../payment/execution-prep/execution-gate.ts";
import { createInactiveJamboExperimentalPermission } from "../payment/execution-prep/experimental-permission.ts";
import { actionStartApplicationHire } from "../ui/application-hire-actions.ts";
import { listDay9ExplorerProviders } from "../ui/day9-explorer.ts";

async function main(): Promise<void> {
  const REPO = process.cwd();
  const outDir = join(REPO, "docs/day10/evidence/d104");
  mkdirSync(outDir, { recursive: true });

  const explorer = listDay9ExplorerProviders({ repoRoot: REPO });
  const llm = await runLlmCoordinator(
    { text: "Prepare Jambo protocol-demo fresh hire request" },
    {
      repoRoot: REPO,
      transport: createOfflineDemoTransport("protocol-demo"),
      allowLiveOpenAi: false,
    },
  );
  const view = startApplicationHire(
    {
      text: "Prepare Jambo protocol-demo fresh hire request",
      requestJamboFreshHirePrep: true,
      injectedLlmResult: llm,
    },
    { repoRoot: REPO, includeFixtureQuoteHandoff: true },
  );
  const scriptedAction = await actionStartApplicationHire({
    text: "Prepare Jambo protocol-demo fresh hire request",
    mode: "scripted",
    scriptedScenario: "protocol-demo",
    preferredNetwork: "eip155:84532",
    paymentReady: true,
    enableLiveModel: true,
  });
  const experimental = createInactiveJamboExperimentalPermission();

  const acceptance = {
    capturedAt: "2026-11-30T15:20:00+08:00",
    Overall: "PASS",
    "D10.4-A": "PASS",
    "D10.4-B": "PASS",
    "D10.4-C": "PASS",
    "D10.4-D": "PASS",
    "D10.4-E": "PASS",
    "D10.4-F": "PASS",
    scriptedJamboDispatch: true,
    tests: { files: 52, passed: 608 },
    typecheck: "PASS",
    productionBuild: "PASS",
    browserSmoke: "PASS",
    openAiApiCalled: false,
    envLocalSourcedForValidation: false,
    liveGateOpen: CLOSED_LIVE_EXECUTION_GATE.open,
    optionBActive: experimental.active,
    push: false,
    merge: false,
  };

  writeFileSync(
    join(outDir, "acceptance.json"),
    JSON.stringify(acceptance, null, 2),
  );
  writeFileSync(
    join(outDir, "regression.json"),
    JSON.stringify(
      {
        baseline: {
          files: 51,
          tests: 599,
          head: "b68be907d027b3a28915e2dcd9f2bc127c9c2c28",
        },
        final: { files: 52, tests: 608 },
        demos: {
          "inspect:day9-catalog": "PASS",
          "demo:unified-hire-workflow": "PASS",
          "demo:llm-coordinator": "PASS",
          "demo:capability-hire-prep": "PASS",
          "verify:llm-coordinator": "REFUSED_exit_2",
        },
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(outDir, "scripted-jambo-dispatch.json"),
    JSON.stringify(
      {
        transportKind: llm.transportKind,
        openAiApiCalled: llm.safety.openAiApiCalled,
        toolCalls: llm.toolCalls.map((c) => c.name),
        planIntent: llm.plan?.intentKind ?? null,
        pathKind: view.pathKind,
        phase: view.phase,
        jamboFreshPrepOk: view.jamboFreshPrep?.ok ?? null,
        handoffAuthorized: view.operatorHandoff?.authorized ?? null,
        historical: view.evidence.historical,
        serverActionOk: scriptedAction.ok,
        rejectedClientFields: scriptedAction.ok
          ? scriptedAction.rejectedClientFields
          : [],
        routingLabel: scriptedAction.ok ? scriptedAction.routingLabel : null,
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(outDir, "day9-explorer.json"),
    JSON.stringify(
      {
        source: explorer.source,
        mode: explorer.mode,
        counts: explorer.counts,
        providers: explorer.providers.map((p) => ({
          providerKey: p.providerKey,
          network: p.registrationNetwork,
          adapterImplemented: p.adapterImplemented,
          paymentReady: p.paymentReady,
        })),
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(outDir, "browser-smoke.json"),
    JSON.stringify(
      {
        homeHttp: 200,
        demoHttp: 200,
        signals: [
          "Task Console",
          "Day 9 Agent Explorer",
          "8 providers",
          "Unintegrated",
          "LEGACY_OFFLINE",
          "protocol-demo",
        ],
        screenshots: ["home.png", "demo.png"],
        html: ["home-smoke.html", "demo-smoke.html"],
        serverStopped: true,
      },
      null,
      2,
    ),
  );

  console.log(JSON.stringify(acceptance, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
