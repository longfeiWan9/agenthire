/**
 * D10.5 — Write offline evidence under docs/day10/evidence/d105/.
 * STRICTLY_OFFLINE — never sources .env.local; never calls OpenAI.
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { startApplicationHire } from "../hiring/application-hiring-service.ts";
import { prepareJamboFreshHireRequest } from "../hiring/jambo-hire-prep.ts";
import { buildOperatorExecutionHandoff } from "../hiring/operator-execution-handoff.ts";
import { canonicalSerialize } from "../hiring/approval-policy.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../payment/execution-prep/execution-gate.ts";
import { createInactiveJamboExperimentalPermission } from "../payment/execution-prep/experimental-permission.ts";
import { actionStartApplicationHire } from "../ui/application-hire-actions.ts";
import {
  isLegacyMarketplaceEvidenceAbsent,
  CATALOG_EVIDENCE_PATH,
} from "../ui/catalog-store.ts";
import { listDay9ExplorerProviders } from "../ui/day9-explorer.ts";

async function main(): Promise<void> {
  const REPO = process.cwd();
  const outDir = join(REPO, "docs/day10/evidence/d105");
  mkdirSync(outDir, { recursive: true });

  const explorer = listDay9ExplorerProviders({ repoRoot: REPO });
  const experimental = createInactiveJamboExperimentalPermission();

  const journeys = [];
  for (const step of [
    {
      id: "pga-deterministic",
      payload: {
        text: "Get wallet facts for 0x5932e2003d309d478Bc80F301faCc84e2BB2c605",
        structuredInputsJson: JSON.stringify({
          address: "0x5932e2003d309d478Bc80F301faCc84e2BB2c605",
        }),
        preferredNetwork: "eip155:8453",
        mode: "deterministic" as const,
      },
    },
    {
      id: "agent402-scripted",
      payload: {
        text: "Validate this JSON against my schema",
        mode: "scripted" as const,
        scriptedScenario: "json-validation" as const,
        preferredNetwork: "eip155:8453",
      },
    },
    {
      id: "jambo-historical",
      payload: {
        text: "Inspect historical verified Jambo hire",
        mode: "scripted" as const,
        scriptedScenario: "jambo-historical" as const,
        preferredNetwork: "eip155:84532",
      },
    },
    {
      id: "scripted-llm-jambo-fresh",
      payload: {
        text: "Prepare Jambo protocol-demo fresh hire request",
        mode: "scripted" as const,
        scriptedScenario: "protocol-demo" as const,
        preferredNetwork: "eip155:84532",
      },
    },
  ]) {
    const result = await actionStartApplicationHire(step.payload);
    journeys.push({
      id: step.id,
      evidenceMethod: "SERVER_ACTION_OFFLINE",
      ok: result.ok,
      pathKind: result.ok ? result.view.pathKind : null,
      phase: result.ok ? result.view.phase : null,
      historical: result.ok ? result.view.evidence.historical : null,
      handoffAuthorized: result.ok
        ? (result.view.operatorHandoff?.authorized ?? null)
        : null,
      openAiApiCalled: result.openAiApiCalled,
      routingLabel: result.ok ? result.routingLabel : null,
      error: result.ok ? null : result.error,
    });
  }

  const prep = prepareJamboFreshHireRequest({
    repoRoot: REPO,
    userRequest: "Prepare Jambo protocol-demo fresh hire request",
    includeFixtureQuote: true,
  });
  const handoff = prep.ok ? buildOperatorExecutionHandoff(prep) : null;
  let integrityOk = false;
  let mutationDetected = false;
  if (handoff) {
    const binding = {
      schemaVersion: handoff.schemaVersion,
      providerKey: handoff.providerKey,
      method: handoff.method,
      endpointUrl: handoff.endpointUrl,
      network: handoff.network,
      amountAtomic: handoff.amountAtomic,
      wireAsset: handoff.wireAsset,
      wirePayTo: handoff.wirePayTo,
      requestDigest: handoff.requestDigest,
      authorized: false,
      activeApprovalCreated: false,
      liveGateOpen: false,
      optionBActive: false,
      quoteProvenance: handoff.quoteProvenance,
    };
    const recomputed = createHash("sha256")
      .update(canonicalSerialize(binding))
      .digest("hex");
    integrityOk = recomputed === handoff.integrityFingerprint;
    const mutatedFp = createHash("sha256")
      .update(
        canonicalSerialize({
          ...binding,
          amountAtomic: "999999",
        }),
      )
      .digest("hex");
    mutationDetected = mutatedFp !== handoff.integrityFingerprint;
  }

  const view = startApplicationHire(
    {
      text: "Prepare Jambo protocol-demo fresh hire request",
      requestJamboFreshHirePrep: true,
    },
    { repoRoot: REPO, includeFixtureQuoteHandoff: true },
  );

  const day11 = {
    mode: "READ_ONLY_AUDIT / NO_LIVE_RUNNER / NO_LIVE_QUOTE / NO_LIVE_MODEL",
    prerequisites: [
      {
        id: "fresh-unpaid-402",
        status: "NOT_OBSERVED_THIS_RUN",
        blocker: true,
      },
      {
        id: "wire-integrity-accepted-pin",
        status: "FIXTURE_ONLY",
        blocker: true,
      },
      {
        id: "new-human-approval-fingerprint",
        status: "NOT_CREATED",
        blocker: true,
      },
      {
        id: "funded-payer",
        status: "NOT_VERIFIED",
        blocker: true,
      },
      {
        id: "live-gate-open",
        status: CLOSED_LIVE_EXECUTION_GATE.open ? "OPEN" : "CLOSED",
        blocker: !CLOSED_LIVE_EXECUTION_GATE.open,
      },
      {
        id: "option-b-active",
        status: experimental.active ? "ACTIVE" : "INACTIVE",
        blocker: !experimental.active,
      },
      {
        id: "guarded-signer",
        status: "NOT_INJECTED",
        blocker: true,
      },
      {
        id: "attempt-ledger",
        status: "NOT_RESERVED",
        blocker: true,
      },
      {
        id: "settlement-verify",
        status: "NOT_RUN",
        blocker: true,
      },
      {
        id: "suitable-dns",
        status: "NOT_ASSERTED",
        blocker: true,
      },
      {
        id: "historical-tx-not-attached",
        status: view.evidence.historical === false ? "OK_FOR_FRESH_PREP" : "CHECK",
        blocker: false,
      },
      {
        id: "handoff-ui-consumer",
        status: "PRESENT_APPLICATION_HIRE_REVIEW",
        blocker: false,
      },
      {
        id: "result-correlation",
        status:
          view.jamboFreshPrep?.ok &&
          view.operatorHandoff &&
          view.operatorHandoff.providerKey ===
            (view.jamboFreshPrep.ok
              ? view.jamboFreshPrep.providerKey
              : null)
            ? "CORRELATED"
            : "GAP",
        blocker: false,
      },
      {
        id: "handoff-integrity-fingerprint",
        status: integrityOk ? "STABLE" : "FAIL",
        mutationSensitive: mutationDetected,
        blocker: !integrityOk,
      },
    ],
    optionBSemantics:
      "INACTIVE — createInactiveJamboExperimentalPermission(); display-only; not authorization",
    liveRunner: false,
    liveQuote: false,
    liveModel: false,
  };

  const topBlockers = day11.prerequisites
    .filter((p) => p.blocker)
    .map((p) => p.id);

  writeFileSync(
    join(outDir, "day9-explorer.json"),
    JSON.stringify(
      {
        counts: explorer.counts,
        jambo: explorer.providers.find((p) => p.providerKey.includes("jambo")),
        integrationKinds: explorer.providers.map((p) => ({
          providerKey: p.providerKey,
          integrationKind: p.integrationKind,
          integrationLabel: p.integrationLabel,
        })),
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(outDir, "server-journeys.json"),
    JSON.stringify({ journeys }, null, 2),
  );

  writeFileSync(
    join(outDir, "day11-readiness.json"),
    JSON.stringify(
      {
        day11,
        topBlockers,
        handoffIntegrityOk: integrityOk,
        mutationDetected,
        integrityFingerprint: handoff?.integrityFingerprint ?? null,
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(outDir, "isolation-notes.json"),
    JSON.stringify(
      {
        trackedCatalogPath: "tests/fixtures/d94a",
        legacyMarketplaceEvidencePath: CATALOG_EVIDENCE_PATH,
        legacyEvidenceAbsentInThisCwd: isLegacyMarketplaceEvidenceAbsent(REPO),
        envLocalPresent: existsSync(join(REPO, ".env.local")),
        credentialFreeIntent:
          "allowlisted env without OPENAI/wallet/auth switches; do not source .env.local",
      },
      null,
      2,
    ),
  );

  const browserPath = join(outDir, "browser-journeys.json");
  const browser = existsSync(browserPath)
    ? JSON.parse(readFileSync(browserPath, "utf8"))
    : null;

  console.log(
    JSON.stringify(
      {
        outDir,
        explorerCounts: explorer.counts,
        serverJourneysOk: journeys.every((j) => j.ok),
        browserPresent: Boolean(browser),
        day11TopBlockers: topBlockers,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
