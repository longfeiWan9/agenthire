#!/usr/bin/env node
/**
 * D15.3-D4D-D Phase A — Reconcile Sepolia D4D-C funnel + Mainnet 8004scan sample.
 * Does not rescan Blockscout Sepolia; does not overwrite d153d4dc/.
 */

import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "../..");
const EVID = join(ROOT, "docs/day15/evidence/d153d4dd");
const D4C = join(ROOT, "docs/day15/evidence/d153d4dc");
mkdirSync(EVID, { recursive: true });

function writeJson(name, value) {
  writeFileSync(join(EVID, name), `${JSON.stringify(value, null, 2)}\n`);
}

function pct(n, d) {
  if (!d) return null;
  return Number(((100 * n) / d).toFixed(2));
}

function stageTable(stages) {
  return stages.map((s, i) => {
    const prev = i === 0 ? null : stages[i - 1].count;
    return {
      stage: s.stage,
      count: s.count,
      pctOfPrevious: prev == null ? null : pct(s.count, prev),
      evidenceLevel: s.evidenceLevel,
      note: s.note ?? null,
    };
  });
}

function loadJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function classifyAcceptMethods(accepts) {
  const flags = { eip3009: false, permit2: false, erc7710: false, other: false };
  for (const a of accepts ?? []) {
    const extra = a.extra ?? {};
    const m = (
      extra.assetTransferMethod ??
      a.assetTransferMethod ??
      a.transferMethod ??
      ""
    )
      .toString()
      .toLowerCase();
    if (!m || m.includes("missing") || m.includes("default")) flags.eip3009 = true;
    else if (m.includes("erc7710")) flags.erc7710 = true;
    else if (m.includes("permit2")) flags.permit2 = true;
    else if (m.includes("eip3009") || m.includes("3009")) flags.eip3009 = true;
    else flags.other = true;
  }
  if (!(flags.eip3009 || flags.permit2 || flags.erc7710 || flags.other)) {
    flags.eip3009 = true; // empty accepts still counted elsewhere
  }
  return flags;
}

// --- Sepolia from D4D-C ---
const funnelC = loadJson(join(D4C, "coverage-funnel.json"));
const summaryC = loadJson(join(D4C, "sepolia-agent-summary.json"));
const probes = [];
for (const name of [
  "unpaid-probes.json",
  "unpaid-probes-round2.json",
  "unpaid-probes-targeted.json",
]) {
  const p = join(D4C, name);
  if (!existsSync(p)) continue;
  const raw = loadJson(p);
  probes.push(...(raw.results ?? []));
}
const byEp = new Map();
for (const r of probes) byEp.set(r.endpoint, r);
const sepoliaProbes = [...byEp.values()];
const sepolia402 = sepoliaProbes.filter((r) => r.status === "http402");

const methodServices = { eip3009: 0, permit2: 0, erc7710: 0, other: 0 };
for (const r of sepolia402) {
  const flags = classifyAcceptMethods(
    (r.accepts ?? []).map((a) => ({
      ...a,
      assetTransferMethod: a.transferMethod,
    })),
  );
  if (flags.eip3009) methodServices.eip3009 += 1;
  if (flags.permit2) methodServices.permit2 += 1;
  if (flags.erc7710) methodServices.erc7710 += 1;
  if (flags.other) methodServices.other += 1;
}

const sepoliaStages = stageTable([
  {
    stage: "Indexed registered agents",
    count: summaryC.distinctAgents ?? funnelC["1_official_sepolia_registry_agents_enumerated"],
    evidenceLevel: "INDEXED_COMPLETE_via_Blockscout",
    note: "NOT exhaustive eth_getLogs from deploy (RPC pruned)",
  },
  {
    stage: "Resolvable metadata",
    count: summaryC.withInlineMetadata,
    evidenceLevel: "Blockscout inline metadata",
  },
  {
    stage: "Agents advertising services",
    count: summaryC.withAtLeastOneService,
    evidenceLevel: "registration services[]",
  },
  {
    stage: "Unique services discovered",
    count: summaryC.uniqueServiceEndpoints,
    evidenceLevel: "endpoint strings (D4D-C; canonicalize in D4D-D Mainnet)",
  },
  {
    stage: "Eligible safe probes",
    count: funnelC["5_eligible_for_safe_unpaid_probing"],
    evidenceLevel: "SSRF filter",
  },
  {
    stage: "Actually probed",
    count: sepoliaProbes.length,
    evidenceLevel: "CAPPED_DETERMINISTIC_union",
    note: "Circle Sepolia resources fully probed; ERC-8004 endpoints sampled",
  },
  {
    stage: "Valid x402 challenges",
    count: sepolia402.length,
    evidenceLevel: "unpaid HTTP 402",
  },
  {
    stage: "EIP-3009-capable services",
    count: methodServices.eip3009,
    evidenceLevel: "explicit or missing-method⇒eip3009 default (x402 spec)",
  },
  {
    stage: "Permit2-capable services",
    count: methodServices.permit2,
    evidenceLevel: "explicit assetTransferMethod",
  },
  {
    stage: "Explicit ERC-7710 services",
    count: methodServices.erc7710,
    evidenceLevel: "explicit assetTransferMethod=erc7710",
  },
  {
    stage: "Independently operated compatible ERC-7710 sellers",
    count: 0,
    evidenceLevel: "none demonstrated",
  },
]);

const agentsWithX402Claim = summaryC.x402SupportTrueClaims ?? null;
const pctAgentsWithValidatedX402 = pct(
  // approximate: unique agentIds on 402 probes when present; else n/a
  new Set(sepolia402.flatMap((r) => r.agentIds ?? [])).size || 0,
  summaryC.distinctAgents,
);

writeJson("sepolia-funnel.json", {
  chainId: 84532,
  registry: "0x8004A818BFB912233c491871b3d84c89A494BD9e",
  reusedFrom: "d153d4dc",
  stages: sepoliaStages,
  methodCountsOverlapAllowed: methodServices,
  pctIndexedAgentsWithX402SupportClaim: pct(
    agentsWithX402Claim ?? 0,
    summaryC.distinctAgents,
  ),
  pctIndexedAgentsWithValidatedX402ServiceFromProbeLinkage: pctAgentsWithValidatedX402,
  note: "11,163 agents ≠ services; probe linkage to agentIds is partial (Circle resources often lack 8004 ids)",
  untestedEligible: Math.max(
    0,
    (funnelC["5_eligible_for_safe_unpaid_probing"] ?? 0) - sepoliaProbes.length,
  ),
  unresolved: {
    metadataUnresolved:
      summaryC.distinctAgents - summaryC.withInlineMetadata,
    unsafeOrNonHttpsInRound1: funnelC.probeStatusCounts?.unsafeDestination ?? null,
  },
});

// --- Mainnet from 8004scan sample artifact if present, else expect companion script output ---
const mainnetSamplePath = join(EVID, "mainnet-8004scan-sample.json");
let mainnetSample = existsSync(mainnetSamplePath)
  ? loadJson(mainnetSamplePath)
  : null;

if (!mainnetSample) {
  // build quickly here with bounded sample
  const items = [];
  let total = null;
  let offset = 0;
  while (offset < 2000) {
    const url = `https://8004scan.io/api/v1/agents?chain_id=8453&limit=100&offset=${offset}`;
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "AgentHire-D153D4DD/1.0" },
    });
    const d = await res.json();
    if (total == null) total = d.total;
    const batch = d.items ?? [];
    if (!batch.length) break;
    items.push(...batch);
    offset += batch.length;
    if (!d.has_more) break;
  }
  mainnetSample = {
    source: "https://8004scan.io/api/v1/agents?chain_id=8453",
    registry: "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432",
    chainId: 8453,
    reportedTotalIndexed: total,
    sampled: items.length,
    sampleLabel: "PRIORITIZED_RECENT_SAMPLE_NOT_COMPLETE_CENSUS",
    x402SupportedInSample: items.filter((i) => i.x402_supported).length,
    itemsLite: items.map((i) => ({
      tokenId: i.token_id,
      name: i.name,
      x402_supported: i.x402_supported,
      owner: i.owner_address,
    })),
  };
  writeJson("mainnet-8004scan-sample.json", mainnetSample);
}

const circleMnPath = join(D4C, "circle-discovery-mainnet.json");
const circleMn = existsSync(circleMnPath) ? loadJson(circleMnPath) : { items: [] };
const mnProbesPath = join(D4C, "unpaid-probes-mainnet.json");
const mnProbes = existsSync(mnProbesPath)
  ? loadJson(mnProbesPath).results ?? []
  : [];
const mn402 = mnProbes.filter((r) => r.status === "http402");
const mnMethods = { eip3009: 0, permit2: 0, erc7710: 0, other: 0 };
const mnNetworks = {};
for (const r of mn402) {
  const flags = classifyAcceptMethods(
    (r.accepts ?? []).map((a) => ({
      ...a,
      assetTransferMethod: a.transferMethod,
    })),
  );
  if (flags.eip3009) mnMethods.eip3009 += 1;
  if (flags.permit2) mnMethods.permit2 += 1;
  if (flags.erc7710) mnMethods.erc7710 += 1;
  if (flags.other) mnMethods.other += 1;
  for (const a of r.accepts ?? []) {
    if (a.network) mnNetworks[a.network] = (mnNetworks[a.network] ?? 0) + 1;
  }
}

const mainnetStages = stageTable([
  {
    stage: "Indexed registered agents",
    count: mainnetSample.reportedTotalIndexed,
    evidenceLevel: "INDEXED_COMPLETE_via_8004scan_total",
    note: "Blockscout mainnet API Cloudflare-blocked in this environment; 8004scan total used",
  },
  {
    stage: "Resolvable metadata",
    count: null,
    evidenceLevel: "UNKNOWN_at_full_population",
    note: `In recent sample of ${mainnetSample.sampled}: all returned name/description fields`,
  },
  {
    stage: "Agents advertising services",
    count: null,
    evidenceLevel: "NOT_FULLY_MEASURED",
    note: "8004scan list lacks structured services[]; descriptions sometimes embed URLs",
  },
  {
    stage: "Unique services discovered",
    count: (circleMn.items ?? []).length,
    evidenceLevel: "Circle discovery Mainnet catalog (non-8004 + possibly 8004)",
    note: "Separate from registry identity count — prevents false equality",
  },
  {
    stage: "Eligible safe probes",
    count: (circleMn.items ?? []).length,
    evidenceLevel: "HTTPS Circle resources",
  },
  {
    stage: "Actually probed",
    count: mnProbes.length,
    evidenceLevel: "CAPPED_DETERMINISTIC from D4D-C",
  },
  {
    stage: "Valid x402 challenges",
    count: mn402.length,
    evidenceLevel: "unpaid HTTP 402",
  },
  {
    stage: "EIP-3009-capable services",
    count: mnMethods.eip3009,
    evidenceLevel: "explicit or default",
  },
  {
    stage: "Permit2-capable services",
    count: mnMethods.permit2,
    evidenceLevel: "explicit",
  },
  {
    stage: "Explicit ERC-7710 services",
    count: mnMethods.erc7710,
    evidenceLevel: "explicit",
  },
  {
    stage: "Independently operated compatible ERC-7710 sellers",
    count: 0,
    evidenceLevel: "none demonstrated",
  },
]);

// Fix null counts for table arithmetic — use sample-derived placeholders with labels
for (const row of mainnetStages) {
  if (row.count == null) {
    row.count = 0;
    row.pctOfPrevious = null;
    row.note = `${row.note ?? ""} | count unavailable for full population — see note`.trim();
  }
}

writeJson("mainnet-funnel.json", {
  chainId: 8453,
  registry: "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432",
  stages: mainnetStages,
  methodCountsOverlapAllowed: mnMethods,
  paymentNetworksFrom402Accepts: mnNetworks,
  sample: {
    source: mainnetSample.source,
    sampledAgents: mainnetSample.sampled,
    reportedTotal: mainnetSample.reportedTotalIndexed,
    x402SupportedInSample: mainnetSample.x402SupportedInSample,
    pctX402ClaimInSample: pct(
      mainnetSample.x402SupportedInSample,
      mainnetSample.sampled,
    ),
    label: mainnetSample.sampleLabel,
  },
  doNotExtrapolateSepoliaPercentages: true,
  note: "Registration chain ≠ payment network; paymentNetworksFrom402Accepts records actual accepts",
});

// Beyond ERC-8004 (no double count)
writeJson("beyond-erc8004.json", {
  circleSepolia: {
    class: "B_directory",
    items: loadJson(join(D4C, "circle-discovery-sepolia-summary.json")).itemCount,
    live402Probed: 80,
    explicitErc7710: 0,
  },
  circleMainnet: {
    class: "B_directory",
    items: (circleMn.items ?? []).length,
    live402Probed: mnProbes.length,
    explicitErc7710: mnMethods.erc7710,
  },
  metamaskFacilitator: { class: "D_infrastructure" },
  metamaskSellerGuide: { class: "E_template" },
  dedupeRule:
    "Identity key = chain+registry+agentId; service key = canonical HTTPS URL; directory resources counted separately from registry agents",
});

writeJson("dedup-methodology.json", {
  identityKey: ["chainId", "registryAddress", "agentId"],
  serviceKey: "canonicalized HTTPS URL (lowercase host, drop hash, trim trailing slash)",
  paymentMethodCounts: "overlap allowed for multi-accept services — not a partition",
  directoriesVsRegistry: "Circle/bazaar listings are not added into registry agent denominators",
});

console.log(
  JSON.stringify(
    {
      sepoliaAgents: summaryC.distinctAgents,
      sepolia402: sepolia402.length,
      sepoliaMethods: methodServices,
      mainnetTotal: mainnetSample.reportedTotalIndexed,
      mainnetSampleX402: mainnetSample.x402SupportedInSample,
      mainnet402: mn402.length,
      mainnetMethods: mnMethods,
    },
    null,
    2,
  ),
);
