/**
 * D18.2 — operator helper for the bounded Base Mainnet manual-payment QA window.
 *
 * Wraps the existing durable acceptance activation (acceptance-activation.ts).
 * It never signs, never pays, and never runs without --execute. The window it
 * opens is fixed by the existing implementation: Agent402 on Base Mainnet,
 * at most 2 paid attempts, 0.001 USDC per payment, 0.002 USDC aggregate,
 * at most 30 minutes, no auto-renew, bound to one payer wallet.
 *
 *   pnpm exec tsx src/scripts/d18-manual-qa-window.ts status
 *   pnpm exec tsx src/scripts/d18-manual-qa-window.ts activate --payer 0x… --authorized-by "<PO name>" [--minutes 30] [--execute]
 *   pnpm exec tsx src/scripts/d18-manual-qa-window.ts close --reason "<why>" [--execute]
 *
 * Activation must be followed by a restart of the app (the running server
 * caches the closed record) with AGENTHIRE_MANUAL_PAYMENT_POLICY=acceptance
 * and AGENTHIRE_UNPAID_QUOTE_NETWORK=1.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ACCEPTANCE_MAX_VALIDITY_MS,
  activateD141cAcceptance,
  closeD141cAcceptance,
  readAcceptanceActivation,
} from "../payment/execution-prep/acceptance-activation.ts";
import { acceptanceActivationPath } from "../payment/execution-prep/acceptance-activation.ts";
import { hireScopedDurablePath } from "../payment/execution-prep/hire-scoped-durable-limits.ts";

const args = process.argv.slice(2);
const cmd = args[0] ?? "status";
const flag = (name: string): string | null => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] ?? null) : null;
};
const execute = args.includes("--execute");
const dir = flag("dir") ?? join(process.cwd(), "docs/day14/evidence/d141c/durable");

function summarize(r: ReturnType<typeof readAcceptanceActivation>) {
  return {
    status: r.status,
    policyId: r.policyId,
    network: r.network,
    boundPayer: r.boundPayer,
    expiresAtIso: r.expiresAtIso,
    perHireMaxAtomic: r.perHireMaxAtomic,
    aggregateBudgetAtomic: r.aggregateBudgetAtomic,
    maxPaidAttemptsTotal: r.maxPaidAttemptsTotal,
    liveNetworkPaymentAuthorized: r.liveNetworkPaymentAuthorized,
  };
}

function usedCounters() {
  const p = hireScopedDurablePath(dir);
  if (!existsSync(p)) return { paidAttemptsUsed: 0, amountAtomicUsed: "0", path: p, exists: false };
  const j = JSON.parse(readFileSync(p, "utf8"));
  return { paidAttemptsUsed: j.paidAttemptsUsed, amountAtomicUsed: j.amountAtomicUsed, path: p, exists: true };
}

if (cmd === "status") {
  console.log(JSON.stringify({ activation: summarize(readAcceptanceActivation(dir)), counters: usedCounters() }, null, 2));
} else if (cmd === "activate") {
  const payer = flag("payer");
  const by = flag("authorized-by");
  const minutes = Math.min(Number(flag("minutes") ?? "30"), ACCEPTANCE_MAX_VALIDITY_MS / 60000);
  if (!payer || !by) throw new Error("activate requires --payer 0x… and --authorized-by <name>");
  const prior = readAcceptanceActivation(dir);
  if (prior.notes.some((n) => n.includes("D18.2-B QA window"))) {
    throw new Error(
      "the approved D18.2-B manual window was already opened once; a new window needs a new PO approval (no renewal)",
    );
  }
  const counters = usedCounters();
  const plan = {
    willArchiveAndResetCounters: counters.exists && counters.paidAttemptsUsed > 0,
    counters,
    payer,
    authorizedBy: by,
    minutes,
    fixedCaps: { service: "Agent402 JSON validation", network: "eip155:8453", perPaymentAtomic: "1000", aggregateAtomic: "2000", maxPaidAttempts: 2 },
    execute,
  };
  console.log(JSON.stringify({ plan }, null, 2));
  if (execute) {
    if (plan.willArchiveAndResetCounters) {
      const snap = JSON.parse(readFileSync(counters.path, "utf8"));
      const unresolved = (snap.hires ?? []).filter(
        (h: { paidUncertain: number; paidReserved: number; paidCompleted: number }) =>
          h.paidUncertain >= 1 || (h.paidReserved >= 1 && h.paidCompleted < 1),
      );
      if (unresolved.length > 0) {
        throw new Error(
          `refusing to reset aggregate counters: ${unresolved.length} unresolved/uncertain paid attempt(s) on record`,
        );
      }
      const archive = join(dir, "archive");
      mkdirSync(archive, { recursive: true });
      const stamp = Date.now();
      copyFileSync(counters.path, join(archive, `hire-scoped-durable-limits.${stamp}.json`));
      const prior = acceptanceActivationPath(dir);
      if (existsSync(prior)) copyFileSync(prior, join(archive, `acceptance-activation.${stamp}.json`));
      // Only the aggregate window counters restart; per-hire records (replay /
      // duplicate / uncertain-blocks-replace protection) are preserved verbatim.
      const tmp = `${counters.path}.${stamp}.tmp`;
      writeFileSync(
        tmp,
        JSON.stringify({ ...snap, paidAttemptsUsed: 0, amountAtomicUsed: "0", updatedAtIso: new Date().toISOString() }, null, 2) + "\n",
      );
      renameSync(tmp, counters.path);
    }
    const rec = activateD141cAcceptance({
      boundPayer: payer as `0x${string}`,
      authorizedBy: by,
      validityMs: minutes * 60000,
      evidenceDir: dir,
      notes: ["D18.2-B QA window — opened by operator helper after PO-approved boundaries"],
    });
    console.log(JSON.stringify({ activated: summarize(rec) }, null, 2));
  }
} else if (cmd === "close") {
  const reason = flag("reason") ?? "QA window closed";
  console.log(JSON.stringify({ closing: reason, execute }, null, 2));
  if (execute) console.log(JSON.stringify({ closed: summarize(closeD141cAcceptance({ reason, evidenceDir: dir })) }, null, 2));
} else {
  throw new Error(`unknown command ${cmd}`);
}
