/**
 * Seed one local-demo lifetime policy for C1 screenshot QA.
 * LOCAL ANVIL ONLY.
 */
import { createLocalDemoPolicy } from "../payment/autonomous/local-demo-runtime.ts";
import { writeSpendingPreferences } from "../payment/autonomous/spending-policy-store.ts";
import {
  readManagedPermissionRegistry,
  writeManagedPermissionRegistry,
} from "../payment/autonomous/managed-permission-store.ts";
import { scopeFromLocalDemoPolicy } from "../payment/autonomous/managed-permission-registry.ts";
import { enrichLocalDemoPolicyView } from "../payment/autonomous/policy-view-model.ts";

async function main(): Promise<void> {
  const { handles, policy: raw } = await createLocalDemoPolicy({
    maxPerPaymentAtomic: 2_000n,
    aggregateCeilingAtomic: 10_000n,
    ttlSeconds: 86_400,
  });
  const policy = enrichLocalDemoPolicyView(raw);
  writeSpendingPreferences({
    policy,
    authorizationMode: "delegatedPolicy",
    note: "C1 screenshot seed — lifetime-local-demo on anvil",
  });
  const registry = readManagedPermissionRegistry();
  const scope = scopeFromLocalDemoPolicy({
    ownerAddress: handles.owner,
    network: "local-anvil",
    chainId: handles.chainId,
    tokenAddress: handles.token,
    sessionKeyAddress: handles.delegate,
  });
  // Clear overlapping actives for clean screenshot seed
  for (const rec of registry.list()) {
    if (rec.status === "active" || rec.status === "pending" || rec.status === "replacing") {
      registry.markRevoked({
        id: rec.id,
        nowUnix: Math.floor(Date.now() / 1000),
        verified: true,
      });
    }
  }
  const created = registry.registerCreate({
    id: policy.policyId,
    scope,
    nowUnix: Math.floor(Date.now() / 1000),
  });
  if (created.ok) {
    registry.confirmActive({
      id: policy.policyId,
      nowUnix: Math.floor(Date.now() / 1000),
      verified: true,
    });
  }
  writeManagedPermissionRegistry(registry);
  console.log(
    JSON.stringify(
      {
        ok: true,
        policyId: policy.policyId,
        budgetKind: policy.budgetKind,
        presentationStatus: policy.presentationStatus,
        remainingAtomic: policy.remainingAtomic,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
