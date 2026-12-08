import {
  __setLabHandlesForTests,
  createPeriodicProductPermission,
} from "../payment/autonomous/periodic-product-runtime.ts";
import {
  bootstrapErc7710LabEnvironment,
  stopLabAnvil,
} from "../payment/erc7710-lab/index.ts";

async function main(): Promise<void> {
  const handles = await bootstrapErc7710LabEnvironment({ port: 8783 });
  __setLabHandlesForTests(handles);
  const created = await createPeriodicProductPermission({
    periodAmountAtomic: 3000n,
    periodDurationSeconds: 86_400,
    perPaymentMaxAtomic: 2000n,
    ttlSeconds: 86_400,
  });
  console.log(JSON.stringify(created, null, 2));
  // Keep anvil alive briefly is unnecessary for UI which reads file store.
  await stopLabAnvil(handles.anvil);
  __setLabHandlesForTests(null);
  if (!created.ok) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
