/**
 * D11.4-C — Offline operator catalog refresh helpers (PD-08).
 *
 * Validates a Day 9 inventory-shaped snapshot and optionally writes it
 * after preserving the previous valid tracked fallback. Never queries
 * live registries, RPC, or providers.
 *
 * OFFLINE_ONLY / NO_RPC / NO_PROVIDER_IO / NO_SIGNING / NO_PAYMENT
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DEFAULT_DAY9_PROVIDER_INVENTORY_FIXTURE,
  loadDay9InventoryProviders,
  type Day9InventoryProvider,
} from "./day9-provider-catalog.ts";

export const DAY9_CATALOG_REFRESH_SCHEMA =
  "d114c-day9-catalog-refresh@1" as const;

export type Day9CatalogSnapshotDocument = {
  readonly schemaVersion: string;
  readonly kind: string;
  readonly mode: string;
  readonly sourceKind: string;
  readonly snapshotAsOf: string;
  readonly notes?: readonly string[];
  readonly providers: readonly Day9InventoryProvider[];
};

export type Day9CatalogValidationResult =
  | {
      readonly ok: true;
      readonly providerCount: number;
      readonly snapshotAsOf: string;
      readonly identityKeys: readonly string[];
      readonly networks: readonly string[];
    }
  | {
      readonly ok: false;
      readonly errors: readonly string[];
    };

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validateProvider(
  provider: unknown,
  index: number,
  seen: Set<string>,
): string[] {
  const errors: string[] = [];
  if (provider == null || typeof provider !== "object") {
    return [`providers[${index}] must be an object`];
  }
  const p = provider as Record<string, unknown>;
  for (const field of [
    "identityKey",
    "providerKey",
    "displayName",
    "agentId",
    "registrationNetwork",
    "serviceCategory",
    "advertisedDescription",
  ] as const) {
    if (!isNonEmptyString(p[field])) {
      errors.push(`providers[${index}].${field} required`);
    }
  }
  if (!p.selectedOperation || typeof p.selectedOperation !== "object") {
    errors.push(`providers[${index}].selectedOperation required`);
  } else {
    const op = p.selectedOperation as Record<string, unknown>;
    if (!isNonEmptyString(op.method) || !isNonEmptyString(op.label)) {
      errors.push(
        `providers[${index}].selectedOperation.method/label required`,
      );
    }
  }
  if (typeof p.adapterImplemented !== "boolean") {
    errors.push(`providers[${index}].adapterImplemented must be boolean`);
  }
  if (typeof p.x402Advertised !== "boolean") {
    errors.push(`providers[${index}].x402Advertised must be boolean`);
  }
  const identityKey = String(p.identityKey ?? "").toLowerCase();
  if (identityKey) {
    if (seen.has(identityKey)) {
      errors.push(`duplicate identityKey: ${String(p.identityKey)}`);
    }
    seen.add(identityKey);
  }
  const network = String(p.registrationNetwork ?? "");
  if (
    network &&
    network !== "eip155:8453" &&
    network !== "eip155:84532" &&
    !network.endsWith(":8453") &&
    !network.endsWith(":84532")
  ) {
    errors.push(
      `providers[${index}].registrationNetwork unsupported: ${network}`,
    );
  }
  return errors;
}

export function validateDay9CatalogSnapshot(
  raw: unknown,
): Day9CatalogValidationResult {
  const errors: string[] = [];
  if (raw == null || typeof raw !== "object") {
    return { ok: false, errors: ["snapshot must be a JSON object"] };
  }
  const doc = raw as Record<string, unknown>;
  if (!isNonEmptyString(doc.schemaVersion)) {
    errors.push("schemaVersion required");
  }
  if (!isNonEmptyString(doc.kind)) {
    errors.push("kind required");
  }
  if (!isNonEmptyString(doc.snapshotAsOf)) {
    errors.push("snapshotAsOf required");
  }
  if (!Array.isArray(doc.providers) || doc.providers.length === 0) {
    errors.push("providers[] must be a non-empty array");
  }
  const seen = new Set<string>();
  const networks = new Set<string>();
  if (Array.isArray(doc.providers)) {
    doc.providers.forEach((provider, index) => {
      errors.push(...validateProvider(provider, index, seen));
      if (provider && typeof provider === "object") {
        const network = String(
          (provider as { registrationNetwork?: string }).registrationNetwork ??
            "",
        );
        if (network) networks.add(network);
      }
    });
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    providerCount: (doc.providers as unknown[]).length,
    snapshotAsOf: String(doc.snapshotAsOf),
    identityKeys: [...seen],
    networks: [...networks].sort(),
  };
}

export function loadOfflineDiscoverySnapshotCandidate(
  absoluteOrRepoRelativePath: string,
  repoRoot: string = process.cwd(),
): unknown {
  const path = absoluteOrRepoRelativePath.startsWith("/")
    ? absoluteOrRepoRelativePath
    : join(repoRoot, absoluteOrRepoRelativePath);
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

/**
 * Validate a candidate inventory and, when requested, atomically replace the
 * tracked fixture after copying the previous valid file aside.
 */
export function refreshDay9TrackedCatalogFromOfflineSnapshot(input: {
  readonly repoRoot?: string;
  readonly candidatePath: string;
  readonly targetRelativePath?: string;
  readonly write?: boolean;
  readonly backupSuffix?: string;
}): {
  readonly validation: Day9CatalogValidationResult;
  readonly wrote: boolean;
  readonly targetPath: string;
  readonly backupPath: string | null;
  readonly fallbackStillValid: boolean;
} {
  const repoRoot = input.repoRoot ?? process.cwd();
  const targetRelativePath =
    input.targetRelativePath ?? DEFAULT_DAY9_PROVIDER_INVENTORY_FIXTURE;
  const targetPath = join(repoRoot, targetRelativePath);

  let fallbackStillValid = false;
  try {
    loadDay9InventoryProviders(repoRoot, targetRelativePath);
    fallbackStillValid = true;
  } catch {
    fallbackStillValid = false;
  }

  const candidate = loadOfflineDiscoverySnapshotCandidate(
    input.candidatePath,
    repoRoot,
  );
  const validation = validateDay9CatalogSnapshot(candidate);
  if (!validation.ok) {
    return {
      validation,
      wrote: false,
      targetPath,
      backupPath: null,
      fallbackStillValid,
    };
  }

  if (!input.write) {
    return {
      validation,
      wrote: false,
      targetPath,
      backupPath: null,
      fallbackStillValid,
    };
  }

  if (!fallbackStillValid && !existsSync(targetPath)) {
    // Still allow first-time write of a valid snapshot.
  } else if (!fallbackStillValid) {
    return {
      validation: {
        ok: false,
        errors: [
          "refusing to overwrite: existing tracked catalog failed validation and no safe fallback is available",
        ],
      },
      wrote: false,
      targetPath,
      backupPath: null,
      fallbackStillValid,
    };
  }

  mkdirSync(dirname(targetPath), { recursive: true });
  let backupPath: string | null = null;
  if (existsSync(targetPath)) {
    backupPath = `${targetPath}.bak${input.backupSuffix ?? ""}`;
    copyFileSync(targetPath, backupPath);
  }
  writeFileSync(targetPath, `${JSON.stringify(candidate, null, 2)}\n`, "utf8");
  return {
    validation,
    wrote: true,
    targetPath,
    backupPath,
    fallbackStillValid,
  };
}
