/**
 * D9.2-C — Safe CLI dry-run for Jambo Sepolia execution prep.
 *
 * NO_REAL_SIGNING / NO_LIVE_PAYMENT / NO_EXCEPTION_ACTIVATION.
 * Optionally refreshes one unpaid Jambo 402 (read-only).
 */

import { writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  buildDraftJamboExecutionProposal,
  createInactiveJamboExperimentalPermission,
  evaluateExperimentalPermission,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  runJamboExecutionDryRun,
} from "../payment/execution-prep/index.ts";

const EVIDENCE = join(process.cwd(), "docs/day9/evidence/d92c");
const HISTORICAL = join(
  process.cwd(),
  "docs/day9/evidence/d92a/d92a-jambo-unpaid-challenge.payment-required.decoded.json",
);

async function maybeFreshUnpaidProbe(): Promise<{
  readonly probed: boolean;
  readonly httpStatus: number | null;
  readonly envelopePath: string;
  readonly note: string;
}> {
  mkdirSync(EVIDENCE, { recursive: true });
  const outHeaders = join(EVIDENCE, "d92c-jambo-unpaid.headers.txt");
  const outBody = join(EVIDENCE, "d92c-jambo-unpaid.body.bin");
  const outDecoded = join(EVIDENCE, "d92c-jambo-unpaid.payment-required.decoded.json");

  try {
    const res = await fetch(JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
      redirect: "manual",
    });
    const headerText = [...res.headers.entries()]
      .map(([k, v]) => `${k}: ${v}`)
      .join("\n");
    writeFileSync(outHeaders, `${headerText}\n`, "utf8");
    const buf = Buffer.from(await res.arrayBuffer());
    writeFileSync(outBody, buf);

    const pr = res.headers.get("PAYMENT-REQUIRED") ?? res.headers.get("payment-required");
    if (pr) {
      const pad = "=".repeat((4 - (pr.length % 4)) % 4);
      const json = Buffer.from(
        pr.replace(/-/g, "+").replace(/_/g, "/") + pad,
        "base64",
      ).toString("utf8");
      const envelope = JSON.parse(json);
      writeFileSync(outDecoded, `${JSON.stringify(envelope, null, 2)}\n`);
      return {
        probed: true,
        httpStatus: res.status,
        envelopePath: outDecoded,
        note: "fresh unpaid probe saved",
      };
    }
    return {
      probed: true,
      httpStatus: res.status,
      envelopePath: HISTORICAL,
      note: "fresh probe lacked PAYMENT-REQUIRED; falling back to historical envelope",
    };
  } catch (err) {
    return {
      probed: false,
      httpStatus: null,
      envelopePath: HISTORICAL,
      note: `fresh probe failed (${err instanceof Error ? err.message : String(err)}); using historical envelope`,
    };
  }
}

async function main(): Promise<void> {
  mkdirSync(EVIDENCE, { recursive: true });
  const permission = createInactiveJamboExperimentalPermission();
  const experimental = evaluateExperimentalPermission(permission);
  const proposal = buildDraftJamboExecutionProposal();
  writeFileSync(
    join(EVIDENCE, "d92c-draft-execution-proposal.json"),
    `${JSON.stringify(proposal, null, 2)}\n`,
  );

  const probe = await maybeFreshUnpaidProbe();
  const envelopePath = existsSync(probe.envelopePath)
    ? probe.envelopePath
    : HISTORICAL;
  const envelope = JSON.parse(readFileSync(envelopePath, "utf8"));

  const dryRun = await runJamboExecutionDryRun({
    envelope,
    ledgerPath: join(EVIDENCE, "d92c-dry-run-ledger.json"),
  });
  writeFileSync(
    join(EVIDENCE, "d92c-dry-run-result.json"),
    `${JSON.stringify({ probe, experimental, dryRun }, null, 2)}\n`,
  );

  console.log(
    JSON.stringify(
      {
        label: proposal.label,
        authorized: proposal.authorized,
        payer: proposal.payer.status,
        experimentalAllowed: experimental.allowed,
        probe,
        dryRun,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
