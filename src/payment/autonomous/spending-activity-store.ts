/**
 * D14.3-B — Durable activity log for local spending-policy product UX.
 * Records create / replace / revoke / settle from real local operations.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

export const SPENDING_ACTIVITY_VERSION = "d143b-spending-activity@1" as const;

export type SpendingActivityKind =
  | "policy_created"
  | "policy_replaced"
  | "policy_revoked"
  | "policy_cleared"
  | "autonomous_settled"
  | "autonomous_rejected";

export type SpendingActivityRecord = {
  readonly id: string;
  readonly kind: SpendingActivityKind;
  readonly atIso: string;
  readonly policyId: string | null;
  readonly hireId: string | null;
  readonly amountAtomic: string | null;
  readonly remainingAtomic: string | null;
  readonly txHash: string | null;
  readonly errorName: string | null;
  readonly summary: string;
  readonly localDemo: true;
  readonly networkLabel: "Local Anvil (31337)";
};

type ActivityFile = {
  readonly version: typeof SPENDING_ACTIVITY_VERSION;
  readonly records: SpendingActivityRecord[];
};

function defaultDir(): string {
  return join(process.cwd(), "docs/day14/evidence/d143b/durable");
}

export function spendingActivityPath(dir?: string): string {
  return join(dir ?? defaultDir(), "spending-activity.json");
}

function emptyFile(): ActivityFile {
  return { version: SPENDING_ACTIVITY_VERSION, records: [] };
}

export function readSpendingActivity(dir?: string): SpendingActivityRecord[] {
  const path = spendingActivityPath(dir);
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<ActivityFile>;
    if (raw.version !== SPENDING_ACTIVITY_VERSION) return [];
    return Array.isArray(raw.records) ? raw.records : [];
  } catch {
    return [];
  }
}

function writeAtomic(path: string, value: ActivityFile): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(tmp, path);
}

export function appendSpendingActivity(
  entry: Omit<SpendingActivityRecord, "id" | "atIso" | "localDemo" | "networkLabel"> & {
    readonly id?: string;
    readonly atIso?: string;
  },
  dir?: string,
): SpendingActivityRecord {
  const record: SpendingActivityRecord = {
    id:
      entry.id ??
      `act-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    kind: entry.kind,
    atIso: entry.atIso ?? new Date().toISOString(),
    policyId: entry.policyId,
    hireId: entry.hireId,
    amountAtomic: entry.amountAtomic,
    remainingAtomic: entry.remainingAtomic,
    txHash: entry.txHash,
    errorName: entry.errorName,
    summary: entry.summary,
    localDemo: true,
    networkLabel: "Local Anvil (31337)",
  };
  const current = readSpendingActivity(dir);
  const next: ActivityFile = {
    version: SPENDING_ACTIVITY_VERSION,
    records: [record, ...current].slice(0, 100),
  };
  writeAtomic(spendingActivityPath(dir), next);
  return record;
}

export function clearSpendingActivityForTests(dir?: string): void {
  writeAtomic(spendingActivityPath(dir), emptyFile());
}
