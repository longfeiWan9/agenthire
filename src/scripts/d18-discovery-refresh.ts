/** D18.2 C2 — unpaid discovery refresh evidence (8004scan indexer GET only; no payment/signing). */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { refreshDay9CatalogFrom8004scan, DAY9_RUNTIME_CATALOG_RELATIVE } from "../marketplace/discovery-8004scan-refresh.ts";
import { listDiscoverAgents } from "../ui/day9-explorer.ts";

const out = process.env.D18_OUT ?? join(process.cwd(), "docs/day18/evidence/c2-discovery");
mkdirSync(out, { recursive: true });
function snapshot(label: string) {
  const all = listDiscoverAgents({ tab: "all" });
  const ready = all.providers.filter((p) => p.integrationKind === "adapter-integrated");
  return {
    label,
    total: all.providers.length,
    mainnet: all.providers.filter((p) => p.registrationNetwork.endsWith(":8453")).length,
    sepolia: all.providers.filter((p) => p.registrationNetwork.endsWith(":84532")).length,
    ready: ready.map((p) => ({ name: p.displayName, identityKey: p.identityKey })),
    hiringUnavailable: all.providers.filter((p) => p.integrationKind === "jambo-offline-bridge").map((p) => p.displayName),
    notIntegrated: all.providers.filter((p) => p.integrationKind === "unintegrated").length,
    identityKeyNetworkAware: all.providers.every((p) => /^eip155:(8453|84532)\/0x[0-9a-fA-F]{40}\/\d+$/.test(p.identityKey)),
  };
}
const runtime = join(process.cwd(), DAY9_RUNTIME_CATALOG_RELATIVE);
if (existsSync(runtime)) copyFileSync(runtime, join(out, "runtime-catalog.before.json"));
const before = snapshot("before");
const res = await refreshDay9CatalogFrom8004scan({});
const after = snapshot("after");
writeFileSync(join(out, "d18-discovery-refresh.json"), JSON.stringify({ capturedAtIso: new Date().toISOString(), result: { ok: res.ok, state: res.state, wrote: res.wrote, snapshotAsOf: res.snapshotAsOf, counts: res.counts, errors: res.errors }, before, after }, null, 2));
console.log(JSON.stringify({ result: { ok: res.ok, state: res.state, wrote: res.wrote, counts: res.counts, errors: res.errors }, before, after }, null, 2));
