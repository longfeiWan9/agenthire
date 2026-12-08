/**
 * D15.3-C1 — File-backed AgentHire-managed permission registry (local evidence only).
 * Fail-closed overlap checks. Not a production database.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { ManagedPermissionRegistry } from "./managed-permission-registry.ts";

function defaultDir(): string {
  return join(process.cwd(), "docs/day15/evidence/d153c1/durable");
}

export function managedPermissionRegistryPath(dir?: string): string {
  return join(dir ?? defaultDir(), "managed-permissions.json");
}

export function readManagedPermissionRegistry(
  dir?: string,
): ManagedPermissionRegistry {
  const path = managedPermissionRegistryPath(dir);
  if (!existsSync(path)) return new ManagedPermissionRegistry();
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    return ManagedPermissionRegistry.fromJson(raw);
  } catch {
    return new ManagedPermissionRegistry();
  }
}

export function writeManagedPermissionRegistry(
  registry: ManagedPermissionRegistry,
  dir?: string,
): void {
  const path = managedPermissionRegistryPath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(registry.toJson(), null, 2)}\n`, "utf8");
  renameSync(tmp, path);
}
