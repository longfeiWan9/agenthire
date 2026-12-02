/**
 * D11.4-C — Operator CLI for offline Day 9 catalog refresh (PD-08).
 *
 * Validates an offline discovery inventory snapshot and optionally writes it
 * to the tracked fixture path. Does not query registries, RPC, or providers.
 *
 * Usage:
 *   pnpm exec tsx src/scripts/refresh-day9-catalog.ts \
 *     --from tests/fixtures/d94a/representative-provider-inventory.json
 *   pnpm exec tsx src/scripts/refresh-day9-catalog.ts \
 *     --from path/to/offline-inventory.json --write
 *
 * After a successful --write, reload the application to consume the updated
 * tracked snapshot. There is no in-browser live Refresh.
 *
 * OFFLINE_ONLY / NO_RPC / NO_PROVIDER_IO / NO_SIGNING / NO_PAYMENT
 */

import { refreshDay9TrackedCatalogFromOfflineSnapshot } from "../marketplace/day9-catalog-refresh.ts";
import { buildDay9ProviderCatalog } from "../marketplace/day9-provider-catalog.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../payment/execution-prep/execution-gate.ts";
import { createInactiveJamboExperimentalPermission } from "../payment/execution-prep/experimental-permission.ts";

function usage(): never {
  console.error(`Usage:
  pnpm exec tsx src/scripts/refresh-day9-catalog.ts --from <offline-inventory.json> [--write] [--json]

Validates a Day 9 inventory-shaped offline snapshot.
Without --write, performs a dry-run validation only.
With --write, replaces the tracked fixture after backing up the previous file.
Never performs live registry/RPC/provider discovery.`);
  process.exit(2);
}

function main(): void {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) usage();

  const fromIdx = args.indexOf("--from");
  const fromPath = fromIdx >= 0 ? args[fromIdx + 1] : null;
  if (!fromPath) usage();

  const write = args.includes("--write");
  const json = args.includes("--json");

  const gate = CLOSED_LIVE_EXECUTION_GATE;
  const experimental = createInactiveJamboExperimentalPermission();
  if (gate.open || experimental.active) {
    throw new Error("refusing to refresh while gate/Option B active");
  }

  const result = refreshDay9TrackedCatalogFromOfflineSnapshot({
    candidatePath: fromPath,
    write,
  });

  if (!result.validation.ok) {
    if (json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.error("Catalog refresh validation FAILED:");
      for (const err of result.validation.errors) {
        console.error(`  - ${err}`);
      }
      console.error(
        `Tracked fallback still valid: ${result.fallbackStillValid}`,
      );
    }
    process.exit(1);
  }

  // Prove the built catalog still constructs after dry-run/write.
  const catalog = buildDay9ProviderCatalog(
    write ? undefined : { inventoryPath: fromPath },
  );

  if (json) {
    console.log(
      JSON.stringify(
        {
          ...result,
          catalogCounts: catalog.counts,
          snapshotAsOf: catalog.snapshotAsOf,
          safety: catalog.safety,
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log("Day 9 catalog refresh — offline validation OK");
  console.log(`  providers: ${result.validation.providerCount}`);
  console.log(`  snapshotAsOf: ${result.validation.snapshotAsOf}`);
  console.log(`  networks: ${result.validation.networks.join(", ")}`);
  console.log(`  wrote: ${result.wrote}`);
  console.log(`  target: ${result.targetPath}`);
  if (result.backupPath) console.log(`  backup: ${result.backupPath}`);
  console.log(
    `  fallbackStillValid: ${result.fallbackStillValid}`,
  );
  console.log(
    "Reload the application after --write. No browser live Refresh is provided.",
  );
}

main();
