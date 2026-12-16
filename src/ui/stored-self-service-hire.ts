/**
 * Read the already-stored self-service paid response for display.
 * Does not call Agent402, sign, or pay.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { formatUsdcAtomic } from "../payment/autonomous/mvp-session-budget.ts";
import { formatFeeAmountLabel } from "./payment-review-display.ts";
import { friendlyOperationName } from "./product-copy.ts";
import {
  buildHireCompletionSummary,
  readJsonValidationOutcome,
  type HireCompletionSummary,
} from "./successive-hire-lifecycle.ts";

const RELATIVE_ROOT =
  "docs/day18/evidence/d185b3/durable/self-service/hires";

export type StoredSelfServiceCompletion = {
  readonly summary: HireCompletionSummary;
  readonly banner: string;
};

type PaidFile = {
  readonly body?: unknown;
};

type OrchestrationFile = {
  readonly ok?: boolean;
  readonly livePayment?: boolean;
  readonly settlementVerified?: boolean;
  readonly serviceOk?: boolean;
  readonly explorerUrl?: string | null;
};

type AuthFile = {
  readonly records?: readonly {
    readonly amountAtomic?: string;
    readonly chainId?: number;
    readonly resourceUrl?: string;
  }[];
};

type LedgerFile = {
  readonly records?: readonly {
    readonly network?: string;
    readonly providerKey?: string;
    readonly endpointUrl?: string;
    readonly amountAtomic?: string;
  }[];
};

/**
 * Latest stored live paid hire under the self-service evidence directory.
 * The validation boolean comes only from that paid body.
 */
export function loadStoredSelfServiceCompletion(
  cwd: string,
): StoredSelfServiceCompletion | null {
  const root = join(cwd, RELATIVE_ROOT);
  if (!existsSync(root)) return null;
  const candidates = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const dir = join(root, entry.name);
      const paidName = readdirSync(dir).find(
        (name) => name.startsWith("live-paid-") && name.endsWith(".json"),
      );
      if (!paidName) return null;
      const paidPath = join(dir, paidName);
      return { dir, paidPath, mtime: statSync(paidPath).mtimeMs };
    })
    .filter((entry): entry is { dir: string; paidPath: string; mtime: number } => entry != null)
    .sort((a, b) => b.mtime - a.mtime);

  for (const candidate of candidates) {
    const loaded = loadOne(candidate.dir, candidate.paidPath);
    if (loaded) return loaded;
  }
  return null;
}

function loadOne(dir: string, paidPath: string): StoredSelfServiceCompletion | null {
  const paid = readJson<PaidFile>(paidPath);
  const outcome = readJsonValidationOutcome(paid?.body);
  if (!paid || !outcome) return null;

  const orchestrationName = readdirSync(dir).find(
    (name) => name.startsWith("live-orchestration-") && name.endsWith(".json"),
  );
  const orchestration = orchestrationName
    ? readJson<OrchestrationFile>(join(dir, orchestrationName))
    : null;
  const auth = readJson<AuthFile>(join(dir, "auth", "per-hire-manual-auth.json"));
  const ledger = readJson<LedgerFile>(join(dir, "attempt-ledger.json"));
  const authRecord = auth?.records?.[0];
  const ledgerRecord = ledger?.records?.[0];
  const amountAtomic = authRecord?.amountAtomic ?? ledgerRecord?.amountAtomic;
  const feeLabel = amountAtomic
    ? formatFeeAmountLabel(formatUsdcAtomic(amountAtomic), "USDC")
    : null;
  const endpoint =
    authRecord?.resourceUrl ?? ledgerRecord?.endpointUrl ?? "";
  const network = ledgerRecord?.network;
  const chainId = authRecord?.chainId;

  const summary = buildHireCompletionSummary({
    flags: {
      offlineOk: false,
      agent402: {
        ok: orchestration?.ok === true,
        settlementVerified: orchestration?.settlementVerified === true,
        serviceOk: orchestration?.serviceOk === true,
        explorerUrl:
          typeof orchestration?.explorerUrl === "string"
            ? orchestration.explorerUrl
            : null,
        settlementClass:
          orchestration?.settlementVerified === true ? "verified" : "not_evaluated",
        validationValid: outcome.valid,
        validationErrors: outcome.errors,
      },
    },
    agent: agentLabel(ledgerRecord?.providerKey),
    service: friendlyOperationName(endpoint || "json-validate"),
    feeLabel,
    networkLabel: networkLabel(network, chainId),
  });
  if (!summary) return null;

  const verified =
    orchestration?.ok === true &&
    orchestration.settlementVerified === true &&
    orchestration.livePayment === true;
  return {
    summary,
    banner: verified
      ? "Hire completed — live Mainnet payment and settlement verified."
      : summary.title,
  };
}

function agentLabel(providerKey: string | undefined): string {
  const match = providerKey?.match(/agent402\/(\d+)/i);
  return match ? `Agent402 #${match[1]}` : "Agent402";
}

function networkLabel(network: string | undefined, chainId: number | undefined): string {
  if (network === "eip155:8453" || chainId === 8453) return "Base Mainnet";
  if (network === "eip155:84532" || chainId === 84532) return "Base Sepolia";
  return network ?? "—";
}

function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}
