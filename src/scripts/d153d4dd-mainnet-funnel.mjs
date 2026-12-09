#!/usr/bin/env node
/**
 * D15.3-D4D-D Phase A2 — Base Mainnet ERC-8004 quantitative funnel (indexed).
 * READ_ONLY / SAFE_UNPAID_HTTP / NO_PAYMENT / NO_SIGNING.
 * Does not overwrite D4D-C evidence.
 */

import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import dns from "node:dns/promises";
import https from "node:https";
import net from "node:net";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "../..");
const EVID = join(ROOT, "docs/day15/evidence/d153d4dd");
mkdirSync(EVID, { recursive: true });

const MAINNET_REGISTRY = "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432";
const MAINNET_DEPLOY = 41_663_783;
const MAX_PROBES = 40;
const SLEEP_MS = 180;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function writeJson(name, value) {
  writeFileSync(join(EVID, name), `${JSON.stringify(value, null, 2)}\n`);
}

function isBlockedIp(address) {
  if (net.isIP(address) === 4) {
    const p = address.split(".").map(Number);
    if ([10, 127, 0].includes(p[0])) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
  }
  if (net.isIP(address) === 6) {
    const l = address.toLowerCase();
    if (l === "::1" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80"))
      return true;
  }
  return false;
}

function assertSafeUrl(raw) {
  const u = new URL(raw);
  if (u.protocol !== "https:") throw new Error("unsafeScheme");
  const host = u.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("blockedHost");
  }
  if (net.isIP(host) && isBlockedIp(host)) throw new Error("blockedIp");
  return u;
}

function canonicalizeEndpoint(raw) {
  try {
    const u = new URL(raw);
    u.hash = "";
    // drop trailing slash except root
    if (u.pathname.length > 1 && u.pathname.endsWith("/")) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.toString();
  } catch {
    return null;
  }
}

function classifyMethod(accept) {
  const extra = accept?.extra ?? {};
  const m = extra.assetTransferMethod ?? accept?.assetTransferMethod;
  if (m == null || m === "") return "eip3009-default-per-x402-spec";
  const lower = String(m).toLowerCase();
  if (lower.includes("erc7710")) return "erc7710";
  if (lower.includes("eip3009") || lower.includes("3009")) return "eip3009";
  if (lower.includes("permit2")) return "permit2";
  if (lower.includes("upto")) return "upto";
  return `other:${lower}`;
}

function extractAccepts(payload) {
  if (!payload || typeof payload !== "object") return [];
  return Array.isArray(payload.accepts) ? payload.accepts : [];
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "AgentHire-D153D4DD-Funnel/1.0",
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* ignore */
  }
  return { ok: res.ok, status: res.status, json, text };
}

async function enumerateMainnet(checkpointPath) {
  const checkpoint = existsSync(checkpointPath)
    ? JSON.parse(readFileSync(checkpointPath, "utf8"))
    : { agents: {}, next_page_params: null, pages: 0, complete: false };
  if (checkpoint.complete && Object.keys(checkpoint.agents).length > 0) {
    console.error(
      `resume mainnet checkpoint agents=${Object.keys(checkpoint.agents).length}`,
    );
    return checkpoint;
  }
  let params = checkpoint.next_page_params;
  let pages = checkpoint.pages ?? 0;
  const agents = { ...checkpoint.agents };
  while (true) {
    let url = `https://base.blockscout.com/api/v2/tokens/${MAINNET_REGISTRY}/instances`;
    if (params) {
      const q = new URLSearchParams(
        Object.fromEntries(
          Object.entries(params).map(([k, v]) => [k, String(v)]),
        ),
      );
      url = `${url}?${q.toString()}`;
    }
    let data;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const res = await fetchJson(url);
        if (!res.ok || !res.json?.items) {
          throw new Error(`blockscout ${res.status}: ${res.text.slice(0, 180)}`);
        }
        data = res.json;
        break;
      } catch (err) {
        console.error(`mainnet page retry ${attempt}: ${err.message ?? err}`);
        await sleep(600 * (attempt + 1));
        if (attempt === 5) throw err;
      }
    }
    for (const it of data.items) {
      const id = String(it.id);
      const md =
        it.metadata && typeof it.metadata === "object" ? it.metadata : null;
      const services = Array.isArray(md?.services) ? md.services : [];
      agents[id] = {
        agentId: id,
        owner: it.owner?.hash ?? null,
        metadataInline: Boolean(md),
        name: md?.name ?? null,
        active: md?.active ?? null,
        x402SupportClaim: md?.x402Support === true,
        services: services.map((s) => ({
          name: s?.name ?? null,
          endpoint: typeof s?.endpoint === "string" ? s.endpoint : null,
        })),
      };
    }
    pages += 1;
    params = data.next_page_params ?? null;
    writeFileSync(
      checkpointPath,
      `${JSON.stringify({
        agents,
        next_page_params: params,
        pages,
        complete: !params,
        updatedAt: new Date().toISOString(),
      })}\n`,
    );
    if (pages % 20 === 0 || !params) {
      console.error(
        `mainnet pages=${pages} agents=${Object.keys(agents).length} next=${JSON.stringify(params)}`,
      );
    }
    if (!params) break;
    await sleep(SLEEP_MS);
  }
  return {
    agents,
    pages,
    complete: true,
    updatedAt: new Date().toISOString(),
  };
}

async function probe(endpoint, meta = {}) {
  try {
    assertSafeUrl(endpoint);
  } catch (e) {
    return {
      endpoint,
      status: "unsafeDestination",
      error: String(e.message ?? e),
      ...meta,
    };
  }
  try {
    const u = new URL(endpoint);
    const records = await dns.lookup(u.hostname, { all: true, verbatim: true });
    for (const r of records) {
      if (isBlockedIp(r.address)) {
        return { endpoint, status: "unsafeDestination", error: "blockedIp", ...meta };
      }
    }
    const pinned = records[0];
    const ex = await new Promise((resolve, reject) => {
      const req = https.request(
        {
          host: pinned.address,
          servername: u.hostname,
          path: `${u.pathname}${u.search}`,
          method: "GET",
          headers: {
            Host: u.hostname,
            Accept: "application/json, */*;q=0.1",
            "User-Agent": "AgentHire-D153D4DD-Funnel/1.0",
          },
          timeout: 12_000,
          rejectUnauthorized: true,
        },
        (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400) {
            reject(new Error(`redirectRejected:${res.headers.location ?? ""}`));
            res.resume();
            return;
          }
          const chunks = [];
          let size = 0;
          res.on("data", (c) => {
            size += c.length;
            if (size > 256 * 1024) {
              reject(new Error("oversized"));
              req.destroy();
              return;
            }
            chunks.push(c);
          });
          res.on("end", () =>
            resolve({
              statusCode: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
              pinned: pinned.address,
            }),
          );
        },
      );
      req.on("timeout", () => {
        req.destroy();
        reject(new Error("timeout"));
      });
      req.on("error", reject);
      req.end();
    });
    let bodyJson = null;
    try {
      bodyJson = JSON.parse(ex.body.toString("utf8"));
    } catch {
      /* ignore */
    }
    let headerPayload = null;
    const hdr = ex.headers["payment-required"];
    if (typeof hdr === "string" && hdr) {
      try {
        headerPayload = JSON.parse(
          Buffer.from(hdr.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString(
            "utf8",
          ),
        );
      } catch {
        try {
          headerPayload = JSON.parse(hdr);
        } catch {
          /* ignore */
        }
      }
    }
    if (ex.statusCode === 401 || ex.statusCode === 403) {
      return { endpoint, status: "authRequired", httpStatus: ex.statusCode, ...meta };
    }
    if (ex.statusCode === 402) {
      const accepts = [
        ...extractAccepts(headerPayload),
        ...extractAccepts(bodyJson),
      ];
      const methods = [...new Set(accepts.map(classifyMethod))];
      const networks = [
        ...new Set(accepts.map((a) => a.network).filter(Boolean)),
      ];
      return {
        endpoint,
        status: "http402",
        httpStatus: 402,
        methods,
        networks,
        accepts: accepts.map((a) => ({
          scheme: a.scheme ?? null,
          network: a.network ?? null,
          asset: a.asset ?? null,
          amount: a.amount ?? a.maxAmountRequired ?? null,
          payTo: a.payTo ?? null,
          transferMethod: classifyMethod(a),
          extra: a.extra ?? null,
        })),
        sha256: createHash("sha256").update(ex.body).digest("hex"),
        ...meta,
      };
    }
    return {
      endpoint,
      status: "non402",
      httpStatus: ex.statusCode,
      bodyPreview: ex.body.toString("utf8").slice(0, 120),
      ...meta,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.startsWith("redirectRejected")) {
      return { endpoint, status: "redirectRejected", error: msg, ...meta };
    }
    if (msg === "timeout") return { endpoint, status: "timeout", ...meta };
    return { endpoint, status: "unreachable", error: msg, ...meta };
  }
}

async function mapPool(items, conc, fn) {
  const out = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(conc, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx], idx);
      }
    }),
  );
  return out;
}

function pct(n, d) {
  if (!d) return null;
  return Number(((100 * n) / d).toFixed(2));
}

function stageTable(stages) {
  const rows = [];
  for (let i = 0; i < stages.length; i++) {
    const prev = i === 0 ? null : stages[i - 1].count;
    rows.push({
      stage: stages[i].stage,
      count: stages[i].count,
      pctOfPrevious: prev == null ? null : pct(stages[i].count, prev),
      evidenceLevel: stages[i].evidenceLevel,
      note: stages[i].note ?? null,
    });
  }
  return rows;
}

async function main() {
  console.error("D4D-D Mainnet funnel…");
  const checkpointPath = join(EVID, "mainnet-blockscout-checkpoint.json");
  const enumeration = await enumerateMainnet(checkpointPath);
  const agents = Object.values(enumeration.agents);

  const withMeta = agents.filter((a) => a.metadataInline);
  const withServices = agents.filter((a) =>
    (a.services ?? []).some((s) => s.endpoint),
  );
  const endpointMap = new Map();
  for (const a of withServices) {
    for (const s of a.services) {
      const canon = s.endpoint ? canonicalizeEndpoint(s.endpoint) : null;
      if (!canon) continue;
      if (!endpointMap.has(canon)) {
        endpointMap.set(canon, {
          endpoint: canon,
          agentIds: [],
          x402SupportClaim: false,
        });
      }
      const e = endpointMap.get(canon);
      e.agentIds.push(a.agentId);
      if (a.x402SupportClaim) e.x402SupportClaim = true;
    }
  }

  let eligible = 0;
  for (const ep of endpointMap.keys()) {
    try {
      assertSafeUrl(ep);
      eligible += 1;
    } catch {
      /* unsafe */
    }
  }

  // Circle mainnet discovery (reuse D4D-C file if present)
  const circlePath = join(
    ROOT,
    "docs/day15/evidence/d153d4dc/circle-discovery-mainnet.json",
  );
  let circleItems = [];
  if (existsSync(circlePath)) {
    const raw = JSON.parse(readFileSync(circlePath, "utf8"));
    circleItems = raw.items ?? [];
  } else {
    const res = await fetchJson(
      "https://api.circle.com/v2/x402/discovery/resources?network=eip155:8453&limit=100&offset=0",
    );
    circleItems = res.json?.items ?? [];
  }

  const probeTargets = [];
  const seen = new Set();
  const add = (endpoint, meta) => {
    const canon = canonicalizeEndpoint(endpoint);
    if (!canon || seen.has(canon)) return;
    try {
      assertSafeUrl(canon);
    } catch {
      return;
    }
    seen.add(canon);
    probeTargets.push({ endpoint: canon, ...meta });
  };
  for (const it of circleItems) {
    if (it.resource) add(it.resource, { reason: "circle-mainnet" });
  }
  for (const [ep, info] of [...endpointMap.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    if (info.x402SupportClaim) add(ep, { reason: "8004-x402-claim", agentIds: info.agentIds });
  }
  for (const [ep, info] of [...endpointMap.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    add(ep, { reason: "8004-service", agentIds: info.agentIds });
  }

  const toProbe = probeTargets.slice(0, MAX_PROBES);
  console.error(`mainnet probing ${toProbe.length}/${probeTargets.length}`);
  const probes = await mapPool(toProbe, 2, (t) => probe(t.endpoint, t));

  const valid402 = probes.filter((p) => p.status === "http402");
  const methodCounts = {
    eip3009: 0,
    permit2: 0,
    erc7710: 0,
    other: 0,
  };
  // multi-offer overlap allowed
  for (const p of valid402) {
    const set = new Set(p.methods ?? []);
    if ([...set].some((m) => m === "eip3009" || m.includes("eip3009"))) {
      methodCounts.eip3009 += 1;
    }
    if ([...set].some((m) => m.includes("permit2"))) methodCounts.permit2 += 1;
    if ([...set].some((m) => m.includes("erc7710"))) methodCounts.erc7710 += 1;
    if (
      ![...set].some(
        (m) =>
          m.includes("eip3009") ||
          m.includes("permit2") ||
          m.includes("erc7710"),
      )
    ) {
      methodCounts.other += 1;
    }
  }

  // payment network separation
  const paymentNetworks = {};
  for (const p of valid402) {
    for (const n of p.networks ?? []) {
      paymentNetworks[n] = (paymentNetworks[n] ?? 0) + 1;
    }
  }

  const agentsWithValidatedX402 = new Set();
  for (const p of valid402) {
    for (const id of p.agentIds ?? []) agentsWithValidatedX402.add(id);
  }

  const funnelStages = stageTable([
    {
      stage: "Indexed registered agents",
      count: agents.length,
      evidenceLevel: "INDEXED_COMPLETE_via_Blockscout",
      note: `deploy block ${MAINNET_DEPLOY}; NOT exhaustive eth_getLogs`,
    },
    {
      stage: "Resolvable metadata",
      count: withMeta.length,
      evidenceLevel: "Blockscout inline metadata",
    },
    {
      stage: "Agents advertising services",
      count: withServices.length,
      evidenceLevel: "registration services[]",
    },
    {
      stage: "Unique services discovered",
      count: endpointMap.size,
      evidenceLevel: "canonicalized HTTPS endpoints",
    },
    {
      stage: "Eligible safe probes",
      count: eligible,
      evidenceLevel: "SSRF filter",
    },
    {
      stage: "Actually probed",
      count: probes.length,
      evidenceLevel: "CAPPED_DETERMINISTIC",
      note: `budget ${MAX_PROBES}; not complete census`,
    },
    {
      stage: "Valid x402 challenges",
      count: valid402.length,
      evidenceLevel: "unpaid HTTP 402",
    },
    {
      stage: "EIP-3009-capable services",
      count: methodCounts.eip3009,
      evidenceLevel: "explicit or x402-default missing method",
    },
    {
      stage: "Permit2-capable services",
      count: methodCounts.permit2,
      evidenceLevel: "explicit assetTransferMethod",
    },
    {
      stage: "Explicit ERC-7710 services",
      count: methodCounts.erc7710,
      evidenceLevel: "explicit assetTransferMethod=erc7710",
    },
    {
      stage: "Independently operated compatible ERC-7710 sellers",
      count: 0,
      evidenceLevel: "none demonstrated",
    },
  ]);

  writeJson("mainnet-registry-enumeration.json", {
    registry: MAINNET_REGISTRY,
    chainId: 8453,
    deployBlock: MAINNET_DEPLOY,
    complete: enumeration.complete,
    pages: enumeration.pages,
    distinctAgents: agents.length,
    enumerationLabel: "INDEXED_COMPLETE_VIA_BLOCKSCOUT_NOT_RAW_ETH_GETLOGS",
  });
  writeJson("mainnet-agent-summary.json", {
    distinctAgents: agents.length,
    withInlineMetadata: withMeta.length,
    withAtLeastOneService: withServices.length,
    uniqueServiceEndpoints: endpointMap.size,
    x402SupportTrueClaims: agents.filter((a) => a.x402SupportClaim).length,
    eligibleSafeProbes: eligible,
  });
  writeJson("mainnet-unpaid-probes.json", {
    probed: probes.length,
    results: probes,
  });
  writeJson("mainnet-funnel.json", {
    chainId: 8453,
    registry: MAINNET_REGISTRY,
    stages: funnelStages,
    methodCountsOverlapAllowed: methodCounts,
    paymentNetworksFrom402Accepts: paymentNetworks,
    pctIndexedAgentsWithValidatedX402Service: pct(
      agentsWithValidatedX402.size,
      agents.length,
    ),
    agentsWithValidatedX402ServiceCount: agentsWithValidatedX402.size,
    untestedEligible: Math.max(0, eligible - probes.length),
    note: "Payment networks recorded from x402 accepts — not assumed equal to registration chain",
  });

  console.error(
    JSON.stringify(
      {
        agents: agents.length,
        endpoints: endpointMap.size,
        probed: probes.length,
        valid402: valid402.length,
        methods: methodCounts,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
