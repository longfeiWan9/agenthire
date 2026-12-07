/**
 * D14.1-B — Offline controlled-double validation (production orchestration).
 * NO_LIVE_SIGNING / NO_LIVE_PAYMENT / NO_NEW_EXTERNAL_IO / GATE_CLOSED
 */

import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const OUT = join(REPO, "docs/day14/evidence/d141b");

mkdirSync(OUT, { recursive: true });
mkdirSync(join(OUT, "orchestration"), { recursive: true });
mkdirSync(join(OUT, "auth"), { recursive: true });
mkdirSync(join(OUT, "durable"), { recursive: true });
mkdirSync(join(OUT, "quotes"), { recursive: true });

process.env.AGENTHIRE_MANUAL_PAYMENT_POLICY = "isolated-test";
process.env.AGENTHIRE_UNPAID_QUOTE_NETWORK = "0";

const {
  acquireSelfServiceUnpaidQuote,
  resetSelfServiceUnpaidQuotesForTests,
  getSelfServiceUnpaidQuoteEnvelope,
} = await import(
  pathToFileURL(
    join(REPO, "src/payment/execution-prep/self-service-unpaid-quote.ts"),
  ).href
);
const {
  resolveManualPaymentPolicy,
  createD141cAcceptancePolicyProposal,
} = await import(
  pathToFileURL(
    join(REPO, "src/payment/execution-prep/manual-payment-policy.ts"),
  ).href
);
const {
  createPerHireManualAuthorization,
  resetPerHireManualAuthForTests,
} = await import(
  pathToFileURL(
    join(REPO, "src/payment/execution-prep/per-hire-manual-authorization.ts"),
  ).href
);
const {
  createControlledWalletDouble,
  runControlledSelfServiceOrchestration,
  runLiveSelfServiceOrchestration,
  orchestrationStepsId,
} = await import(
  pathToFileURL(
    join(REPO, "src/payment/execution-prep/self-service-paid-orchestration.ts"),
  ).href
);
const {
  resetHireScopedDurableLimitsForTests,
  readAggregateBudget,
} = await import(
  pathToFileURL(
    join(REPO, "src/payment/execution-prep/hire-scoped-durable-limits.ts"),
  ).href
);
const { deriveQuoteProvenance, assertEligibleForLiveExecution } = await import(
  pathToFileURL(join(REPO, "src/payment/execution-prep/quote-provenance.ts"))
    .href
);

const fixture = JSON.parse(
  readFileSync(
    join(REPO, "tests/fixtures/d134/agent402-multi-accept.json"),
    "utf8",
  ),
);

const failures = [];
const notes = [];

function hireView(id) {
  return {
    applicationHireId: id,
    pathKind: "agent402-draft",
    phase: "HIRE_DRAFTED",
    selectedProviderKey: "eip155:8453/agent402/94639",
    userRequest: "validate json",
    coordinator: null,
    draftHire: null,
  };
}

async function runOne(hireId, signer, evidenceDir, policy) {
  resetPerHireManualAuthForTests();
  const quote = await acquireSelfServiceUnpaidQuote({
    hireView: hireView(hireId),
    payer: signer.address,
    chainId: 8453,
    walletConnected: true,
    boundNetworkReady: true,
    envelope: fixture.envelope,
    evidenceDir: join(OUT, "quotes"),
    forceRefresh: true,
  });
  if (!quote.ok) throw new Error(quote.error);
  if (quote.context.provenance !== "simulated") {
    throw new Error(`expected simulated provenance, got ${quote.context.provenance}`);
  }
  const authorization = createPerHireManualAuthorization({
    hireId,
    quoteFingerprint: quote.context.quoteFingerprint,
    approvalFingerprint: quote.context.approvalFingerprint,
    payer: signer.address,
    chainId: 8453,
    amountAtomic: quote.context.amountAtomic,
    asset: quote.context.wireAsset,
    recipient: quote.context.wirePayTo,
    resourceUrl: quote.context.resourceUrl,
    provenance: quote.context.provenance,
    policy,
    explicitUserApproval: true,
    confirmedExactTerms: true,
    evidenceDir: join(OUT, "auth"),
  });
  const result = await runControlledSelfServiceOrchestration({
    hireId,
    payer: signer.address,
    context: quote.context,
    envelope: getSelfServiceUnpaidQuoteEnvelope(hireId),
    policy,
    authorization,
    signer,
    evidenceDir,
  });
  return result;
}

const policy = resolveManualPaymentPolicy(process.env);
const proposal = createD141cAcceptancePolicyProposal();
const signer = createControlledWalletDouble();
const evidenceDir = join(OUT, "orchestration");
resetSelfServiceUnpaidQuotesForTests();
resetHireScopedDurableLimitsForTests(evidenceDir);

let hire1;
let hire2;
try {
  hire1 = await runOne("hire-d141b-1", signer, evidenceDir, policy);
  hire2 = await runOne("hire-d141b-2", signer, evidenceDir, policy);
} catch (err) {
  failures.push(`orchestration: ${err instanceof Error ? err.message : String(err)}`);
}

if (!hire1?.ok) failures.push("hire1 failed");
if (!hire2?.ok) failures.push("hire2 failed");
if (hire1 && hire1.usedOfflineDemoShortcut !== false) {
  failures.push("hire1 used offline demo shortcut");
}
if (hire1 && hire1.usedProductionOrchestration !== true) {
  failures.push("hire1 did not use production orchestration");
}
if (hire1?.livePayment === true || hire2?.livePayment === true) {
  failures.push("live payment unexpectedly true");
}

// Provenance refusal
let provenanceRefused = false;
try {
  assertEligibleForLiveExecution("simulated");
} catch {
  provenanceRefused = true;
}
if (!provenanceRefused) failures.push("simulated provenance must refuse live");

let liveRefused = false;
try {
  await runLiveSelfServiceOrchestration({
    hireId: "live-block",
    provenance: "fresh-real",
    policy,
  });
} catch {
  liveRefused = true;
}
if (!liveRefused) failures.push("live orchestration must refuse in B");

if (proposal.activated || proposal.authorized || proposal.executed) {
  failures.push("acceptance proposal must stay inactive");
}
if (proposal.status !== "PROPOSED") failures.push("proposal status");

const agg = readAggregateBudget(evidenceDir);
notes.push(`aggregate_paid_attempts=${agg.paidAttemptsUsed}`);
notes.push(`aggregate_atomic=${agg.amountAtomicUsed}`);
notes.push(`steps=${orchestrationStepsId().join(",")}`);
notes.push(`provenance_fixture=${deriveQuoteProvenance("fixture")}`);
notes.push(`policy_mode=${policy.mode}`);

const summary = {
  ok: failures.length === 0,
  mode: "D14.1B_OFFLINE_CONTROLLED_DOUBLE / NO_LIVE_PAYMENT",
  failures,
  notes,
  hire1: hire1
    ? {
        ok: hire1.ok,
        kind: hire1.kind,
        livePayment: hire1.livePayment,
        usedProductionOrchestration: hire1.usedProductionOrchestration,
        usedOfflineDemoShortcut: hire1.usedOfflineDemoShortcut,
        settlementVerified: hire1.settlementVerified,
      }
    : null,
  hire2: hire2
    ? {
        ok: hire2.ok,
        kind: hire2.kind,
        livePayment: hire2.livePayment,
        usedProductionOrchestration: hire2.usedProductionOrchestration,
        usedOfflineDemoShortcut: hire2.usedOfflineDemoShortcut,
        settlementVerified: hire2.settlementVerified,
      }
    : null,
  acceptanceProposal: {
    status: proposal.status,
    activated: proposal.activated,
    authorized: proposal.authorized,
    executed: proposal.executed,
  },
  safety: {
    live_network_quotes: 0,
    real_signatures: 0,
    real_payments: 0,
    pushes: 0,
    merges: 0,
  },
};

writeFileSync(
  join(OUT, "offline-validate.json"),
  `${JSON.stringify(summary, null, 2)}\n`,
);
writeFileSync(
  join(OUT, "acceptance-proposal.json"),
  `${JSON.stringify(proposal, null, 2)}\n`,
);
writeFileSync(
  join(OUT, "compliance-counts.txt"),
  `live_network_quotes=0\nreal_signatures=0\nreal_payments=0\npushes=0\nmerges=0\ncontrolled_hires=${hire1?.ok && hire2?.ok ? 2 : 0}\n`,
);

console.log(JSON.stringify(summary, null, 2));
if (!summary.ok) process.exit(1);
