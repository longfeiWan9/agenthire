/**
 * D14.3 — Durable local-demo spending policy + payment mode preferences.
 * File-backed under docs/day14/evidence/d142-d143/durable (or override).
 * NOT a live Mainnet authorization.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { PaymentAuthorizationMode, SpendingPolicyView } from "./types.ts";

export const SPENDING_PREFS_VERSION = "d143-spending-prefs@1" as const;

export type SpendingPreferencesRecord = {
  readonly version: typeof SPENDING_PREFS_VERSION;
  readonly authorizationMode: PaymentAuthorizationMode;
  readonly localDemo: true;
  readonly liveNetworkPaymentEnabled: false;
  readonly optionBActive: false;
  readonly policy: SpendingPolicyView | null;
  readonly updatedAtIso: string;
  readonly note: string;
};

function defaultDir(): string {
  return join(process.cwd(), "docs/day14/evidence/d142-d143/durable");
}

export function spendingPrefsPath(dir?: string): string {
  return join(dir ?? defaultDir(), "spending-preferences.json");
}

function emptyPrefs(): SpendingPreferencesRecord {
  return {
    version: SPENDING_PREFS_VERSION,
    authorizationMode: "manualApproval",
    localDemo: true,
    liveNetworkPaymentEnabled: false,
    optionBActive: false,
    policy: null,
    updatedAtIso: new Date(0).toISOString(),
    note: "Default manual approval. Autonomous local demo policy not armed.",
  };
}

export function readSpendingPreferences(
  dir?: string,
): SpendingPreferencesRecord {
  const path = spendingPrefsPath(dir);
  if (!existsSync(path)) return emptyPrefs();
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<
      SpendingPreferencesRecord
    >;
    if (raw.version !== SPENDING_PREFS_VERSION) return emptyPrefs();
    return {
      version: SPENDING_PREFS_VERSION,
      authorizationMode: normalizeAuthorizationMode(raw.authorizationMode),
      localDemo: true,
      liveNetworkPaymentEnabled: false,
      optionBActive: false,
      policy: (raw.policy as SpendingPolicyView | null) ?? null,
      updatedAtIso: raw.updatedAtIso ?? new Date(0).toISOString(),
      note: raw.note ?? "",
    };
  } catch {
    return emptyPrefs();
  }
}

function normalizeAuthorizationMode(
  mode: unknown,
): PaymentAuthorizationMode {
  if (mode === "delegatedPolicy") return "delegatedPolicy";
  if (mode === "eip3009Session") return "eip3009Session";
  return "manualApproval";
}

function writeAtomic(path: string, value: SpendingPreferencesRecord): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(tmp, path);
}

export function writeSpendingPreferences(
  patch: {
    readonly authorizationMode?: PaymentAuthorizationMode;
    readonly policy?: SpendingPolicyView | null;
    readonly note?: string;
  },
  dir?: string,
): SpendingPreferencesRecord {
  const current = readSpendingPreferences(dir);
  const next: SpendingPreferencesRecord = {
    version: SPENDING_PREFS_VERSION,
    authorizationMode: patch.authorizationMode ?? current.authorizationMode,
    localDemo: true,
    liveNetworkPaymentEnabled: false,
    optionBActive: false,
    policy: patch.policy === undefined ? current.policy : patch.policy,
    updatedAtIso: new Date().toISOString(),
    note:
      patch.note ??
      (patch.authorizationMode === "delegatedPolicy"
        ? "Local demo autonomous mode — contract-enforced policy path."
        : patch.authorizationMode === "eip3009Session"
          ? "EIP-3009 session mode — operational one-shot controls (NOT ERC-7710 periodic ceilings)."
          : "Manual approval — each paid hire needs wallet confirmation."),
  };
  writeAtomic(spendingPrefsPath(dir), next);
  return next;
}

export function clearSpendingPreferences(dir?: string): SpendingPreferencesRecord {
  const next = emptyPrefs();
  writeAtomic(spendingPrefsPath(dir), {
    ...next,
    updatedAtIso: new Date().toISOString(),
    note: "Cleared — manual approval default restored.",
  });
  return readSpendingPreferences(dir);
}
