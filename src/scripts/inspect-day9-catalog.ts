/**
 * D9.4-A — Safe offline inspection of Day 9 provider catalog + historical evidence.
 *
 * NO_SIGNING / NO_LIVE_PAYMENT / NO_PRIVATE_KEYS / NO_REPLAY
 */

import {
  buildDay9ProviderCatalog,
  formatDay9CatalogOverview,
  formatProviderDetail,
} from "../marketplace/day9-provider-catalog.ts";
import {
  getSuccessfulJamboHire,
  loadHistoricalExecutionEvidence,
} from "../marketplace/historical-execution.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../payment/execution-prep/execution-gate.ts";
import { createInactiveJamboExperimentalPermission } from "../payment/execution-prep/experimental-permission.ts";

function main(): void {
  const args = process.argv.slice(2);
  const detailKey = (() => {
    const idx = args.indexOf("--provider");
    return idx >= 0 ? args[idx + 1] : null;
  })();
  const jamboOnly = args.includes("--jambo");
  const json = args.includes("--json");

  const gate = CLOSED_LIVE_EXECUTION_GATE;
  const experimental = createInactiveJamboExperimentalPermission();
  if (gate.open || experimental.active) {
    throw new Error("refusing to run while gate/Option B active");
  }

  const catalog = buildDay9ProviderCatalog();
  const historical = loadHistoricalExecutionEvidence();

  if (json) {
    if (jamboOnly) {
      console.log(
        JSON.stringify(
          {
            jambo: catalog.providers.find((p) => p.agentId === "368") ?? null,
            successfulHire: getSuccessfulJamboHire(historical),
            safety: catalog.safety,
          },
          null,
          2,
        ),
      );
      return;
    }
    if (detailKey) {
      const entry =
        catalog.providers.find(
          (p) =>
            p.identityKey === detailKey ||
            p.agentId === detailKey ||
            p.providerKey === detailKey ||
            p.displayName.toLowerCase().includes(detailKey.toLowerCase()),
        ) ?? null;
      console.log(JSON.stringify(entry, null, 2));
      return;
    }
    console.log(JSON.stringify(catalog, null, 2));
    return;
  }

  console.log(formatDay9CatalogOverview(catalog));
  console.log("");
  console.log(
    `historical attempts loaded: ${historical.document.attempts.length} (successful=${historical.successful.length}, failed=${historical.failed.length})`,
  );

  if (jamboOnly || !detailKey) {
    const jambo = catalog.providers.find((p) => p.agentId === "368");
    if (jambo) {
      console.log("\n--- Jambo detail ---\n");
      console.log(formatProviderDetail(jambo));
    }
  }

  if (detailKey) {
    const entry = catalog.providers.find(
      (p) =>
        p.identityKey === detailKey ||
        p.agentId === detailKey ||
        p.providerKey === detailKey ||
        p.displayName.toLowerCase().includes(detailKey.toLowerCase()),
    );
    if (!entry) {
      console.error(`provider not found: ${detailKey}`);
      process.exitCode = 1;
      return;
    }
    console.log("\n--- Provider detail ---\n");
    console.log(formatProviderDetail(entry));
  }

  if (!detailKey && !jamboOnly) {
    const unpaid = catalog.providers.find(
      (p) =>
        p.executionProofLevel === "unpaid_compatible_historical" &&
        p.agentId !== "368",
    );
    const noAdapter = catalog.providers.find(
      (p) => !p.adapterImplemented && p.serviceCategory !== "protocol-demonstration",
    );
    if (unpaid) {
      console.log("\n--- Example unpaid-compatible provider ---\n");
      console.log(formatProviderDetail(unpaid));
    }
    if (noAdapter && noAdapter.identityKey !== unpaid?.identityKey) {
      console.log("\n--- Example provider without adapter ---\n");
      console.log(formatProviderDetail(noAdapter));
    }
  }

  console.log("\nSafety:");
  console.log(
    JSON.stringify(
      {
        ...catalog.safety,
        inspectionTriggersPayment: false,
        inspectionAccessesPrivateKeys: false,
      },
      null,
      2,
    ),
  );
}

main();
