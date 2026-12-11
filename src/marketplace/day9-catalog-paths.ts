/**
 * D17.2 — Day 9 catalog path resolution (tracked LKG vs runtime refresh).
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_DAY9_PROVIDER_INVENTORY_FIXTURE } from "./day9-provider-catalog-constants.ts";

export const DAY9_RUNTIME_CATALOG_RELATIVE =
  ".data/day9-runtime-catalog.json" as const;

function looksLikeValidSnapshot(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as {
      providers?: unknown;
    };
    return Array.isArray(raw.providers) && raw.providers.length > 0;
  } catch {
    return false;
  }
}

export function resolveDay9CatalogInventoryPath(
  repoRoot: string = process.cwd(),
): {
  readonly path: string;
  readonly source: "runtime" | "tracked";
  readonly relativePath: string;
} {
  const runtimeAbs = join(repoRoot, DAY9_RUNTIME_CATALOG_RELATIVE);
  const trackedAbs = join(repoRoot, DEFAULT_DAY9_PROVIDER_INVENTORY_FIXTURE);
  if (looksLikeValidSnapshot(runtimeAbs)) {
    return {
      path: runtimeAbs,
      source: "runtime",
      relativePath: DAY9_RUNTIME_CATALOG_RELATIVE,
    };
  }
  return {
    path: trackedAbs,
    source: "tracked",
    relativePath: DEFAULT_DAY9_PROVIDER_INVENTORY_FIXTURE,
  };
}
