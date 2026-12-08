/**
 * D15.3-C2 — File-backed periodic product store + process-local serialization.
 * Single-process demo hardening: atomic writes, in-process mutex, fail-closed.
 * Cross-process / multi-host atomicity is NOT guaranteed (documented).
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  PERIODIC_PRODUCT_STORE_VERSION,
  type PeriodicProductPermissionRecord,
  type PeriodicProductStore,
} from "./periodic-product-types.ts";

function defaultDir(): string {
  return join(process.cwd(), "docs/day15/evidence/d153c2/durable");
}

export function periodicProductStorePath(dir?: string): string {
  return join(dir ?? defaultDir(), "periodic-permissions.json");
}

function emptyStore(): PeriodicProductStore {
  return {
    version: PERIODIC_PRODUCT_STORE_VERSION,
    selectedPermissionId: null,
    permissions: [],
    updatedAtIso: new Date(0).toISOString(),
  };
}

/** Process-local mutex for fail-closed overlapping creates in one Node process. */
let chain: Promise<unknown> = Promise.resolve();

export async function withPeriodicStoreLock<T>(
  fn: () => Promise<T> | T,
): Promise<T> {
  const run = chain.then(() => fn());
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function readPeriodicProductStore(
  dir?: string,
): PeriodicProductStore {
  const path = periodicProductStorePath(dir);
  if (!existsSync(path)) return emptyStore();
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<PeriodicProductStore>;
    if (raw.version !== PERIODIC_PRODUCT_STORE_VERSION) return emptyStore();
    return {
      version: PERIODIC_PRODUCT_STORE_VERSION,
      selectedPermissionId:
        typeof raw.selectedPermissionId === "string"
          ? raw.selectedPermissionId
          : null,
      permissions: Array.isArray(raw.permissions)
        ? (raw.permissions as PeriodicProductPermissionRecord[])
        : [],
      updatedAtIso: raw.updatedAtIso ?? new Date(0).toISOString(),
    };
  } catch {
    return emptyStore();
  }
}

export function writePeriodicProductStore(
  store: PeriodicProductStore,
  dir?: string,
): PeriodicProductStore {
  const path = periodicProductStorePath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const next: PeriodicProductStore = {
    ...store,
    version: PERIODIC_PRODUCT_STORE_VERSION,
    updatedAtIso: new Date().toISOString(),
  };
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  renameSync(tmp, path);
  return next;
}

export function upsertPeriodicPermission(
  record: PeriodicProductPermissionRecord,
  dir?: string,
): PeriodicProductStore {
  const current = readPeriodicProductStore(dir);
  const idx = current.permissions.findIndex((p) => p.id === record.id);
  const permissions = [...current.permissions];
  if (idx >= 0) permissions[idx] = record;
  else permissions.push(record);
  return writePeriodicProductStore(
    {
      ...current,
      permissions,
      selectedPermissionId:
        current.selectedPermissionId ?? record.id,
    },
    dir,
  );
}

export function selectPeriodicPermission(
  id: string | null,
  dir?: string,
): PeriodicProductStore {
  const current = readPeriodicProductStore(dir);
  return writePeriodicProductStore(
    { ...current, selectedPermissionId: id },
    dir,
  );
}

export const PERIODIC_STORE_CONCURRENCY_NOTE =
  "Process-local mutex + atomic file rename harden single-process demo creates. Cross-process or multi-host overlapping creates are not strongly serialized; AgentHire fail-closes on known registry conflicts but does not provide a production database lock." as const;
