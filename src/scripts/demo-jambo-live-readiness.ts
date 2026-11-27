/**
 * D9.3-A — Final live execution readiness dry assembly.
 *
 * Fresh unpaid Jambo probe + draft proposal + closed-path checks.
 * NO_REAL_SIGNING / NO_LIVE_PAYMENT / NO_EXCEPTION_ACTIVATION.
 */

import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  assessPublicPayer,
  assertLiveExecutionClosed,
  buildDraftJamboExecutionProposal,
  CLOSED_LIVE_EXECUTION_GATE,
  compareOfferToJamboScope,
  createInactiveJamboExperimentalPermission,
  DRAFT_EXECUTION_PROPOSAL_LABEL,
  evaluateExperimentalPermission,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  runJamboExecutionDryRun,
} from "../payment/execution-prep/index.ts";

const EVIDENCE = join(process.cwd(), "docs/day9/evidence/d93a");
const HISTORICAL = join(
  process.cwd(),
  "docs/day9/evidence/d92a/d92a-jambo-unpaid-challenge.payment-required.decoded.json",
);

async function freshUnpaid(): Promise<{
  probed: boolean;
  httpStatus: number | null;
  envelopePath: string;
  note: string;
}> {
  mkdirSync(EVIDENCE, { recursive: true });
  const headersPath = join(EVIDENCE, "d93a-jambo-unpaid.headers.txt");
  const bodyPath = join(EVIDENCE, "d93a-jambo-unpaid.body.bin");
  const decodedPath = join(
    EVIDENCE,
    "d93a-jambo-unpaid.payment-required.decoded.json",
  );
  try {
    const res = await fetch(JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
      redirect: "manual",
    });
    writeFileSync(
      headersPath,
      [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n") + "\n",
    );
    writeFileSync(bodyPath, Buffer.from(await res.arrayBuffer()));
    const pr =
      res.headers.get("PAYMENT-REQUIRED") ??
      res.headers.get("payment-required");
    if (!pr) {
      return {
        probed: true,
        httpStatus: res.status,
        envelopePath: HISTORICAL,
        note: "no PAYMENT-REQUIRED; historical fallback",
      };
    }
    const pad = "=".repeat((4 - (pr.length % 4)) % 4);
    const json = Buffer.from(
      pr.replace(/-/g, "+").replace(/_/g, "/") + pad,
      "base64",
    ).toString("utf8");
    const envelope = JSON.parse(json);
    writeFileSync(decodedPath, `${JSON.stringify(envelope, null, 2)}\n`);
    return {
      probed: true,
      httpStatus: res.status,
      envelopePath: decodedPath,
      note: "fresh unpaid probe saved",
    };
  } catch (err) {
    return {
      probed: false,
      httpStatus: null,
      envelopePath: HISTORICAL,
      note: `probe failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function main(): Promise<void> {
  mkdirSync(EVIDENCE, { recursive: true });
  assertLiveExecutionClosed(CLOSED_LIVE_EXECUTION_GATE);

  const payerAddress =
    process.env.AGENTHIRE_PUBLIC_PAYER_ADDRESS?.trim() || null;
  const payerAssessment = await assessPublicPayer({
    address: payerAddress,
    // No live balance reader in default readiness CLI — designation only.
    reader: null,
  });

  const proposal = buildDraftJamboExecutionProposal({
    payerAddress:
      payerAssessment.status === "DESIGNATED_PUBLIC"
        ? payerAssessment.address
        : null,
    payerAssessment,
  });
  writeFileSync(
    join(EVIDENCE, "d93a-draft-execution-proposal.json"),
    `${JSON.stringify(proposal, null, 2)}\n`,
  );

  const probe = await freshUnpaid();
  const envelopePath = existsSync(probe.envelopePath)
    ? probe.envelopePath
    : HISTORICAL;
  const envelope = JSON.parse(readFileSync(envelopePath, "utf8"));
  const scope = compareOfferToJamboScope(envelope.accepts[0] ?? {});
  writeFileSync(
    join(EVIDENCE, "d93a-offer-scope-compare.json"),
    `${JSON.stringify({ probe, scope }, null, 2)}\n`,
  );

  if (scope.materialChange) {
    writeFileSync(
      join(EVIDENCE, "d93a-stop-material-change.json"),
      `${JSON.stringify({ stop: true, scope }, null, 2)}\n`,
    );
    console.log(
      JSON.stringify(
        {
          label: DRAFT_EXECUTION_PROPOSAL_LABEL,
          stop: "MATERIAL_OFFER_CHANGE",
          scope,
          probe,
        },
        null,
        2,
      ),
    );
    process.exitCode = 2;
    return;
  }

  const permission = createInactiveJamboExperimentalPermission();
  const experimental = evaluateExperimentalPermission(permission);
  const dryRun = await runJamboExecutionDryRun({
    envelope,
    ledgerPath: join(EVIDENCE, "d93a-dry-run-ledger.json"),
  });

  const summary = {
    label: proposal.label,
    authorized: proposal.authorized,
    optionBActive: proposal.optionBActive,
    liveExecutionGateOpen: proposal.liveExecutionGateOpen,
    payer: proposal.payer.status,
    experimentalAllowed: experimental.allowed,
    probe,
    scope,
    dryRun,
  };
  writeFileSync(
    join(EVIDENCE, "d93a-readiness-summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
  );
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
