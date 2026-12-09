#!/usr/bin/env node
/**
 * D15.3-D4D-C — Comprehensive ERC-8004 + x402 ecosystem discovery.
 * Mode: REGISTRY_WIDE_DISCOVERY / READ_ONLY / SAFE_UNPAID_HTTP / NO_SIGNING /
 * NO_PUBLIC_WRITES / NO_FUNDING / NO_X402_SETTLEMENT / NO_PAID_OPENAI.
 *
 * Enumerates Base Sepolia Identity Registry via Blockscout (indexed fallback)
 * with on-chain reconciliation where RPC history allows; probes Circle/x402
 * discovery catalogs; performs SSRF-safe unpaid 402 probes only.
 */

import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import dns from "node:dns/promises";
import https from "node:https";
import http from "node:http";
import net from "node:net";
import { createPublicClient, http as viemHttp, parseAbiItem } from "viem";
import { baseSepolia, base } from "viem/chains";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "../..");
const EVID = join(ROOT, "docs/day15/evidence/d153d4dc");
mkdirSync(EVID, { recursive: true });

const SEPOLIA_REGISTRY = "0x8004A818BFB912233c491871b3d84c89A494BD9e";
const MAINNET_REGISTRY = "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432";
const SEPOLIA_DEPLOY_BLOCK = 36_304_145n;
const MAINNET_DEPLOY_BLOCK = 41_663_783n; // QuickNode / chains.yml
const SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const MAINNET_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const REGISTERED_EVENT = parseAbiItem(
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
);
const TRANSFER_EVENT = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
);

const RPC_SEPOLIA =
  process.env.BASE_SEPOLIA_RPC_URL ?? "https://base-sepolia-rpc.publicnode.com";
const RPC_MAINNET =
  process.env.BASE_MAINNET_RPC_URL ?? "https://base-rpc.publicnode.com";

const MAX_PROBE_REQUESTS = 80;
const PROBE_CONCURRENCY = 2;
const PROBE_TIMEOUT_MS = 12_000;
const PROBE_MAX_BYTES = 256 * 1024;
const BLOCKSCOUT_SLEEP_MS = 180;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function writeJson(name, value) {
  const path = join(EVID, name);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  return path;
}

function isBlockedIp(address) {
  if (net.isIP(address) === 4) {
    const parts = address.split(".").map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIP(address) === 6) {
    const lower = address.toLowerCase();
    if (lower === "::1") return true;
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
    if (lower.startsWith("fe80")) return true;
    if (lower.startsWith("::ffff:")) {
      return isBlockedIp(lower.slice(7));
    }
  }
  return false;
}

function assertSafeUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("invalidUrl");
  }
  if (u.protocol !== "https:") throw new Error("unsafeScheme");
  const host = u.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    throw new Error("blockedHost");
  }
  if (net.isIP(host) && isBlockedIp(host)) throw new Error("blockedIp");
  return u;
}

async function safeHttpsExchange(urlString, method = "GET", body = null) {
  const u = assertSafeUrl(urlString);
  const records = await dns.lookup(u.hostname, { all: true, verbatim: true });
  if (!records.length) throw new Error("dnsEmpty");
  for (const r of records) {
    if (isBlockedIp(r.address)) throw new Error("blockedIp");
  }
  const pinned = records[0];
  const started = Date.now();
  return await new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: pinned.address,
        servername: u.hostname,
        path: `${u.pathname}${u.search}`,
        method,
        headers: {
          Host: u.hostname,
          Accept: "application/json, */*;q=0.1",
          "User-Agent": "AgentHire-D153D4DC-Discovery/1.0",
          ...(body
            ? {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(body),
              }
            : {}),
        },
        timeout: PROBE_TIMEOUT_MS,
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
          if (size > PROBE_MAX_BYTES) {
            reject(new Error("oversized"));
            req.destroy();
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: buf,
            sha256: sha256(buf),
            pinnedAddress: pinned.address,
            elapsedMs: Date.now() - started,
            finalUrl: urlString,
          });
        });
      },
    );
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("timeout"));
    });
    req.on("error", (e) => reject(e));
    if (body) req.write(body);
    req.end();
  });
}

async function fetchJson(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: {
      Accept: "application/json",
      "User-Agent": "AgentHire-D153D4DC-Discovery/1.0",
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json, text };
}

function decodePaymentRequired(headers, bodyBuf) {
  const out = {
    paymentRequiredHeaderPresent: false,
    headerPayload: null,
    bodyPayload: null,
  };
  const hdr =
    headers["payment-required"] ??
    headers["Payment-Required"] ??
    headers["PAYMENT-REQUIRED"];
  if (typeof hdr === "string" && hdr.length > 0) {
    out.paymentRequiredHeaderPresent = true;
    try {
      const padded = hdr.replace(/-/g, "+").replace(/_/g, "/");
      const json = Buffer.from(padded, "base64").toString("utf8");
      out.headerPayload = JSON.parse(json);
    } catch {
      try {
        out.headerPayload = JSON.parse(hdr);
      } catch {
        out.headerPayload = { parseError: true, rawLen: hdr.length };
      }
    }
  }
  try {
    out.bodyPayload = JSON.parse(bodyBuf.toString("utf8"));
  } catch {
    out.bodyPayload = null;
  }
  return out;
}

function extractAccepts(payload) {
  if (!payload || typeof payload !== "object") return [];
  if (Array.isArray(payload.accepts)) return payload.accepts;
  if (payload.accepts && typeof payload.accepts === "object") {
    return [payload.accepts];
  }
  return [];
}

function classifyTransferMethod(accept) {
  const extra = accept?.extra ?? {};
  const m =
    extra.assetTransferMethod ??
    accept?.assetTransferMethod ??
    extra.asset_transfer_method;
  if (m == null || m === "") return "missing-or-unknown";
  const lower = String(m).toLowerCase();
  if (lower.includes("erc7710")) return "erc7710";
  if (lower.includes("eip3009") || lower.includes("3009")) return "eip3009";
  if (lower.includes("permit2")) return "permit2";
  if (lower.includes("upto") || lower === "up-to") return "upto";
  return `other:${lower}`;
}

function classifySellerCategory(input) {
  const { probe, independent, isFixture } = input;
  if (isFixture) return "E";
  if (!probe) return "F";
  if (probe.status === "unsafeDestination" || probe.status === "authRequired") {
    return "D";
  }
  if (probe.status === "timeout" || probe.status === "unreachable") return "D";
  if (probe.status === "http402") {
    const methods = new Set(
      (probe.accepts ?? []).map((a) => classifyTransferMethod(a)),
    );
    if (methods.has("erc7710") && independent) return "A";
    if (methods.has("erc7710") && !independent) return "B";
    if (
      [...methods].some((m) =>
        ["eip3009", "permit2", "upto"].includes(m) || m.startsWith("other"),
      )
    ) {
      return "C";
    }
    if (methods.has("missing-or-unknown")) return "B";
  }
  return "D";
}

async function verifyRegistry(rpcUrl, chainId, registry, expectedDeploy) {
  const client = createPublicClient({
    chain: chainId === 84532 ? baseSepolia : base,
    transport: viemHttp(rpcUrl, { timeout: 30_000 }),
  });
  const reported = await client.getChainId();
  const code = await client.getBytecode({ address: registry });
  const tip = await client.getBlockNumber();
  return {
    rpcUrl: rpcUrl.replace(/\/\/.*@/, "//***@"),
    reportedChainId: reported,
    chainIdOk: reported === chainId,
    registry,
    codePresent: Boolean(code && code !== "0x"),
    codeBytes: code && code !== "0x" ? (code.length - 2) / 2 : 0,
    tipBlock: tip.toString(),
    expectedDeployBlock: expectedDeploy.toString(),
    sources: [
      "https://github.com/erc-8004/erc-8004-contracts README",
      "https://erc-8004.quicknode.com/docs/contracts (Base Sepolia deploy 36304145)",
      "AgentHire src/config/chains.ts IDENTITY_REGISTRY_ADDRESSES",
    ],
  };
}

async function enumerateBlockscoutInstances(checkpointPath) {
  const checkpoint = existsSync(checkpointPath)
    ? JSON.parse(readFileSync(checkpointPath, "utf8"))
    : { agents: {}, next_page_params: null, pages: 0, complete: false };

  if (checkpoint.complete && Object.keys(checkpoint.agents).length > 0) {
    console.error(
      `resume: using complete checkpoint (${Object.keys(checkpoint.agents).length} agents)`,
    );
    return checkpoint;
  }

  let params = checkpoint.next_page_params;
  let pages = checkpoint.pages ?? 0;
  const agents = { ...checkpoint.agents };

  while (true) {
    let url = `https://base-sepolia.blockscout.com/api/v2/tokens/${SEPOLIA_REGISTRY}/instances`;
    if (params) {
      const q = new URLSearchParams(
        Object.fromEntries(
          Object.entries(params).map(([k, v]) => [k, String(v)]),
        ),
      );
      url = `${url}?${q.toString()}`;
    }
    let data;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const res = await fetchJson(url);
        if (!res.ok || !res.json?.items) {
          throw new Error(`blockscout ${res.status}: ${res.text.slice(0, 200)}`);
        }
        data = res.json;
        break;
      } catch (err) {
        console.error(`blockscout page retry ${attempt}: ${err.message ?? err}`);
        await sleep(500 * (attempt + 1));
        if (attempt === 4) throw err;
      }
    }
    for (const it of data.items) {
      const id = String(it.id);
      const md = it.metadata && typeof it.metadata === "object" ? it.metadata : null;
      const services = Array.isArray(md?.services) ? md.services : [];
      agents[id] = {
        agentId: id,
        owner: it.owner?.hash ?? null,
        metadataInline: Boolean(md),
        name: md?.name ?? null,
        description: md?.description ?? null,
        active: md?.active ?? null,
        x402SupportClaim: md?.x402Support === true,
        services: services.map((s) => ({
          name: s?.name ?? null,
          endpoint: typeof s?.endpoint === "string" ? s.endpoint : null,
          type: s?.type ?? null,
        })),
        imageUrl: it.image_url ?? null,
        externalAppUrl: it.external_app_url ?? null,
        type: md?.type ?? null,
        registrations: md?.registrations ?? null,
        supportedTrust: md?.supportedTrust ?? null,
        source: "blockscout-token-instance",
      };
    }
    pages += 1;
    params = data.next_page_params ?? null;
    const snap = {
      agents,
      next_page_params: params,
      pages,
      complete: !params,
      updatedAt: new Date().toISOString(),
    };
    writeFileSync(checkpointPath, `${JSON.stringify(snap)}\n`);
    if (pages % 10 === 0 || !params) {
      console.error(
        `blockscout pages=${pages} agents=${Object.keys(agents).length} next=${JSON.stringify(params)}`,
      );
    }
    if (!params) break;
    await sleep(BLOCKSCOUT_SLEEP_MS);
  }
  return {
    agents,
    next_page_params: null,
    pages,
    complete: true,
    updatedAt: new Date().toISOString(),
  };
}

async function reconcileRecentOnChain(client, tip) {
  // publicnode earliest ~56000000; full tip scan would be tens of thousands of
  // eth_getLogs calls. Spot-check the most recent 50k blocks with adaptive windows
  // and document the pre-prune + unsampled gaps explicitly.
  const earliestKnown = 56_000_000n;
  const sampleDepth = 50_000n;
  const sampleFrom = tip > sampleDepth ? tip - sampleDepth + 1n : earliestKnown;
  const from =
    sampleFrom < earliestKnown ? earliestKnown : sampleFrom;

  const gaps = [
    {
      fromBlock: SEPOLIA_DEPLOY_BLOCK.toString(),
      toBlock: (earliestKnown - 1n).toString(),
      reason:
        "Public RPC pruned history unavailable below ~56000000; deploy block 36304145 not reachable via eth_getLogs on publicnode. Covered by Blockscout indexed enumeration instead.",
    },
  ];
  if (from > earliestKnown) {
    gaps.push({
      fromBlock: earliestKnown.toString(),
      toBlock: (from - 1n).toString(),
      reason:
        "Deterministic spot-check only of the most recent 50k blocks on public RPC; not claimed as full eth_getLogs coverage of the unpruned range.",
    });
  }

  const registeredIds = new Set();
  const mintIds = new Set();
  let window = 2_000n;
  let cursor = from;
  let rangesOk = 0;
  const rangesFailed = [];
  while (cursor <= tip) {
    const to = cursor + window - 1n > tip ? tip : cursor + window - 1n;
    try {
      const logs = await client.getLogs({
        address: SEPOLIA_REGISTRY,
        event: REGISTERED_EVENT,
        fromBlock: cursor,
        toBlock: to,
      });
      for (const log of logs) {
        if (log.args?.agentId != null) {
          registeredIds.add(log.args.agentId.toString());
        }
      }
      const transfers = await client.getLogs({
        address: SEPOLIA_REGISTRY,
        event: TRANSFER_EVENT,
        args: { from: "0x0000000000000000000000000000000000000000" },
        fromBlock: cursor,
        toBlock: to,
      });
      for (const log of transfers) {
        if (log.args?.tokenId != null) {
          mintIds.add(log.args.tokenId.toString());
        }
      }
      rangesOk += 1;
      cursor = to + 1n;
    } catch (err) {
      rangesFailed.push({
        fromBlock: cursor.toString(),
        toBlock: to.toString(),
        error: err instanceof Error ? err.message : String(err),
      });
      if (window > 200n) {
        window = 200n;
        continue;
      }
      // Never silently skip: record failure and advance by 1 block.
      cursor = cursor + 1n;
    }
    if (rangesOk > 0 && rangesOk % 25 === 0) {
      console.error(
        `onchain reconcile cursor=${cursor} registered=${registeredIds.size} failed=${rangesFailed.length}`,
      );
    }
  }
  return {
    scannedFrom: from.toString(),
    scannedTo: tip.toString(),
    reachedTip: true,
    gaps,
    rangesOk,
    rangesFailedCount: rangesFailed.length,
    rangesFailedSample: rangesFailed.slice(0, 20),
    registeredEventCount: registeredIds.size,
    mintTransferCount: mintIds.size,
    registeredEventIdsSample: [...registeredIds].slice(0, 100),
    mintTransferIdsSample: [...mintIds].slice(0, 100),
    note: "PARTIAL on-chain spot-check — complete agent set from Blockscout indexed API; gaps listed explicitly; NOT exhaustive eth_getLogs from deploy",
  };
}

async function fetchCircleDiscovery(network) {
  const items = [];
  let offset = 0;
  for (let page = 0; page < 20; page++) {
    const url = `https://api.circle.com/v2/x402/discovery/resources?network=${encodeURIComponent(network)}&limit=100&offset=${offset}`;
    const res = await fetchJson(url, {
      headers: { "Accept-Encoding": "identity" },
    });
    if (!res.ok || !res.json) break;
    const batch = res.json.items ?? [];
    items.push(...batch);
    const total = res.json.pagination?.total ?? items.length;
    offset += batch.length;
    if (!batch.length || offset >= total) break;
    await sleep(100);
  }
  return items;
}

function analyzeDiscoveryItems(items, network) {
  const methodCounts = {};
  const networkAccepts = [];
  for (const it of items) {
    for (const a of it.accepts ?? []) {
      if (a.network !== network && a.network !== network.replace("eip155:", "")) {
        // still record cross-listed
      }
      if (a.network === network) {
        const m = classifyTransferMethod(a);
        methodCounts[m] = (methodCounts[m] ?? 0) + 1;
        networkAccepts.push({
          resource: it.resource,
          type: it.type,
          scheme: a.scheme,
          network: a.network,
          asset: a.asset,
          amount: a.amount,
          payTo: a.payTo,
          transferMethod: m,
          extra: a.extra ?? null,
          x402Version: it.x402Version ?? a.x402Version ?? null,
        });
      }
    }
  }
  return { methodCounts, networkAccepts, itemCount: items.length };
}

async function mapPool(items, concurrency, fn) {
  const results = [];
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker()),
  );
  return results;
}

async function probeEndpoint(endpoint, meta = {}) {
  try {
    assertSafeUrl(endpoint);
  } catch (err) {
    return {
      endpoint,
      status: "unsafeDestination",
      error: String(err.message ?? err),
      ...meta,
    };
  }
  try {
    const ex = await safeHttpsExchange(endpoint, "GET");
    const decoded = decodePaymentRequired(ex.headers, ex.body);
    const accepts = [
      ...extractAccepts(decoded.headerPayload),
      ...extractAccepts(decoded.bodyPayload),
    ];
    // dedupe by JSON
    const seen = new Set();
    const uniq = [];
    for (const a of accepts) {
      const key = JSON.stringify(a);
      if (seen.has(key)) continue;
      seen.add(key);
      uniq.push(a);
    }
    if (ex.statusCode === 401 || ex.statusCode === 403) {
      return {
        endpoint,
        status: "authRequired",
        httpStatus: ex.statusCode,
        ...meta,
      };
    }
    if (ex.statusCode === 402) {
      return {
        endpoint,
        status: "http402",
        httpStatus: 402,
        pinnedAddress: ex.pinnedAddress,
        sha256: ex.sha256,
        elapsedMs: ex.elapsedMs,
        paymentRequiredHeaderPresent: decoded.paymentRequiredHeaderPresent,
        accepts: uniq.map((a) => ({
          scheme: a.scheme ?? null,
          network: a.network ?? null,
          asset: a.asset ?? null,
          amount: a.amount ?? a.maxAmountRequired ?? null,
          payTo: a.payTo ?? null,
          maxTimeoutSeconds: a.maxTimeoutSeconds ?? null,
          transferMethod: classifyTransferMethod(a),
          extra: a.extra ?? null,
        })),
        methods: [...new Set(uniq.map((a) => classifyTransferMethod(a)))],
        ...meta,
      };
    }
    return {
      endpoint,
      status: "non402",
      httpStatus: ex.statusCode,
      pinnedAddress: ex.pinnedAddress,
      sha256: ex.sha256,
      bodyPreview: ex.body.toString("utf8").slice(0, 200),
      ...meta,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.startsWith("redirectRejected")) {
      return { endpoint, status: "redirectRejected", error: msg, ...meta };
    }
    if (msg === "timeout") return { endpoint, status: "timeout", ...meta };
    if (msg === "blockedIp" || msg === "blockedHost" || msg === "unsafeScheme") {
      return { endpoint, status: "unsafeDestination", error: msg, ...meta };
    }
    return { endpoint, status: "unreachable", error: msg, ...meta };
  }
}

function loadAgentHireCatalogKeys() {
  const paths = [
    join(ROOT, "docs/evidence/provider-catalog.json"),
    join(ROOT, "docs/day9/evidence/d94a/d94a-catalog-summary.json"),
    join(ROOT, "tests/fixtures/d94a/representative-provider-inventory.json"),
  ];
  const keys = new Set();
  const sepoliaIds = new Set();
  for (const p of paths) {
    if (!existsSync(p)) continue;
    try {
      const raw = JSON.parse(readFileSync(p, "utf8"));
      const walk = (node) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) {
          for (const x of node) walk(x);
          return;
        }
        if (typeof node.identityKey === "string") keys.add(node.identityKey);
        if (typeof node.agentId === "string" || typeof node.agentId === "number") {
          if (
            String(node.registryAddress ?? "")
              .toLowerCase()
              .includes("8004a818") ||
            String(node.identityKey ?? "").includes("84532")
          ) {
            sepoliaIds.add(String(node.agentId));
          }
        }
        if (
          typeof node.identityKey === "string" &&
          node.identityKey.startsWith("eip155:84532/")
        ) {
          const parts = node.identityKey.split("/");
          if (parts[2]) sepoliaIds.add(parts[2]);
        }
        for (const v of Object.values(node)) walk(v);
      };
      walk(raw);
    } catch {
      /* ignore */
    }
  }
  return { identityKeys: [...keys], sepoliaAgentIds: [...sepoliaIds], paths };
}

async function main() {
  console.error("D15.3-D4D-C ecosystem discovery starting…");
  const sepoliaReg = await verifyRegistry(
    RPC_SEPOLIA,
    84532,
    SEPOLIA_REGISTRY,
    SEPOLIA_DEPLOY_BLOCK,
  );
  const mainnetReg = await verifyRegistry(
    RPC_MAINNET,
    8453,
    MAINNET_REGISTRY,
    MAINNET_DEPLOY_BLOCK,
  );
  writeJson("registry-verification.json", {
    capturedAtAsiaShanghai: new Date().toLocaleString("en-US", {
      timeZone: "Asia/Shanghai",
    }),
    sepolia: sepoliaReg,
    mainnet: mainnetReg,
    namespacesSeparated: true,
    note: "Mainnet address MUST NOT be used on Sepolia and vice versa",
  });

  const checkpointPath = join(EVID, "blockscout-checkpoint.json");
  const enumeration = await enumerateBlockscoutInstances(checkpointPath);
  const agents = Object.values(enumeration.agents);
  writeJson("sepolia-registry-enumeration.json", {
    source: "blockscout-api-v2-token-instances",
    registry: SEPOLIA_REGISTRY,
    chainId: 84532,
    deployBlockAuthoritative: SEPOLIA_DEPLOY_BLOCK.toString(),
    complete: enumeration.complete,
    pages: enumeration.pages,
    distinctAgents: agents.length,
    holdersReportedEarlier: 5229,
    enumerationLabel: enumeration.complete
      ? "INDEXED_COMPLETE_VIA_BLOCKSCOUT_NOT_RAW_ETH_GETLOGS_FROM_DEPLOY"
      : "PARTIAL",
  });

  // On-chain reconcile (partial spot-check near tip only)
  const client = createPublicClient({
    chain: baseSepolia,
    transport: viemHttp(RPC_SEPOLIA, { timeout: 45_000 }),
  });
  const tip = await client.getBlockNumber();
  let reconcile;
  if (process.env.D153D4DC_SKIP_ONCHAIN === "1") {
    reconcile = {
      skipped: true,
      tipBlock: tip.toString(),
      reason:
        "Skipped by D153D4DC_SKIP_ONCHAIN=1; Blockscout indexed enumeration is primary coverage",
      gaps: [
        {
          fromBlock: SEPOLIA_DEPLOY_BLOCK.toString(),
          toBlock: tip.toString(),
          reason:
            "eth_getLogs from deploy not executed this run; publicnode prunes below ~56M; use Blockscout for complete agent set",
        },
      ],
    };
  } else {
    try {
      reconcile = await reconcileRecentOnChain(client, tip);
    } catch (err) {
      reconcile = {
        error: err instanceof Error ? err.message : String(err),
        tipBlock: tip.toString(),
      };
    }
  }
  writeJson("onchain-reconcile-partial.json", reconcile);

  const withMeta = agents.filter((a) => a.metadataInline);
  const x402Claimed = agents.filter((a) => a.x402SupportClaim);
  const withServices = agents.filter((a) =>
    (a.services ?? []).some((s) => typeof s.endpoint === "string" && s.endpoint),
  );
  const endpointSet = new Map();
  for (const a of withServices) {
    for (const s of a.services) {
      if (!s.endpoint) continue;
      if (!endpointSet.has(s.endpoint)) {
        endpointSet.set(s.endpoint, {
          endpoint: s.endpoint,
          agentIds: [],
          x402SupportClaim: false,
        });
      }
      const e = endpointSet.get(s.endpoint);
      e.agentIds.push(a.agentId);
      if (a.x402SupportClaim) e.x402SupportClaim = true;
    }
  }

  writeJson("sepolia-agent-summary.json", {
    distinctAgents: agents.length,
    withInlineMetadata: withMeta.length,
    withAtLeastOneService: withServices.length,
    uniqueServiceEndpoints: endpointSet.size,
    x402SupportTrueClaims: x402Claimed.length,
    x402ClaimNote:
      "x402Support:true is a registration claim — NOT verified ERC-7710 compatibility",
  });

  // Circle discovery
  const circleSepolia = await fetchCircleDiscovery("eip155:84532");
  const circleMainnet = await fetchCircleDiscovery("eip155:8453");
  const circleSepoliaAnalysis = analyzeDiscoveryItems(
    circleSepolia,
    "eip155:84532",
  );
  const circleMainnetAnalysis = analyzeDiscoveryItems(
    circleMainnet,
    "eip155:8453",
  );
  writeJson("circle-discovery-sepolia.json", {
    source: "https://api.circle.com/v2/x402/discovery/resources?network=eip155:84532",
    classification: "B_or_D_catalog_not_live_402_proof",
    ...circleSepoliaAnalysis,
    items: circleSepolia,
  });
  writeJson("circle-discovery-mainnet.json", {
    source: "https://api.circle.com/v2/x402/discovery/resources?network=eip155:8453",
    classification: "Mainnet_read_only",
    ...circleMainnetAnalysis,
    items: circleMainnet,
  });

  // Deterministic probe prioritization
  const probeTargets = [];
  // 1) endpoints from agents claiming x402Support
  for (const [endpoint, info] of endpointSet) {
    if (info.x402SupportClaim) {
      probeTargets.push({
        endpoint,
        reason: "erc8004-x402Support-true",
        agentIds: info.agentIds,
        independent: true,
        classHint: "A_candidate",
      });
    }
  }
  // 2) Circle Sepolia resources (independent catalog)
  for (const a of circleSepoliaAnalysis.networkAccepts) {
    if (!a.resource) continue;
    probeTargets.push({
      endpoint: a.resource,
      reason: "circle-discovery-sepolia",
      payToListed: a.payTo,
      listedMethod: a.transferMethod,
      independent: true,
      classHint: "B",
    });
  }
  // 3) fill with other unique service endpoints (deterministic sort)
  const remaining = [...endpointSet.keys()]
    .filter((e) => !probeTargets.some((t) => t.endpoint === e))
    .sort();
  for (const endpoint of remaining) {
    probeTargets.push({
      endpoint,
      reason: "erc8004-service-endpoint",
      agentIds: endpointSet.get(endpoint).agentIds,
      independent: true,
      classHint: "F_or_D",
    });
  }

  // dedupe endpoints preserving order
  const seenEp = new Set();
  const deduped = [];
  for (const t of probeTargets) {
    if (seenEp.has(t.endpoint)) continue;
    seenEp.add(t.endpoint);
    deduped.push(t);
  }
  const toProbe = deduped.slice(0, MAX_PROBE_REQUESTS);
  writeJson("probe-plan.json", {
    maxProbeRequests: MAX_PROBE_REQUESTS,
    uniqueCandidateEndpoints: deduped.length,
    selected: toProbe.length,
    prioritization: [
      "1. ERC-8004 agents with x402Support:true service endpoints",
      "2. Circle discovery resources filtered to eip155:84532",
      "3. Remaining ERC-8004 service endpoints (sorted)",
    ],
    selectedTargets: toProbe,
    untestedCount: Math.max(0, deduped.length - toProbe.length),
  });

  console.error(`Probing ${toProbe.length} endpoints (cap ${MAX_PROBE_REQUESTS})…`);
  const probes = await mapPool(toProbe, PROBE_CONCURRENCY, async (t) => {
    const result = await probeEndpoint(t.endpoint, {
      reason: t.reason,
      agentIds: t.agentIds ?? null,
      listedMethod: t.listedMethod ?? null,
    });
    return {
      ...result,
      independent: t.independent !== false,
      category: classifySellerCategory({
        probe: result,
        independent: t.independent !== false,
        isFixture: /localhost|127\.0\.0\.1|fixture|example\.com/i.test(
          t.endpoint,
        ),
      }),
    };
  });
  writeJson("unpaid-probes.json", {
    mode: "SAFE_UNPAID_HTTP_ONLY",
    probed: probes.length,
    results: probes,
  });

  // Mainnet Circle live probe sample (read-only) if Sepolia has no erc7710
  const sepoliaErc7710Probes = probes.filter(
    (p) => p.status === "http402" && (p.methods ?? []).includes("erc7710"),
  );
  let mainnetProbes = [];
  if (sepoliaErc7710Probes.length === 0) {
    const mainnetTargets = [];
    for (const a of circleMainnetAnalysis.networkAccepts) {
      if (a.resource) mainnetTargets.push(a.resource);
    }
    const uniq = [...new Set(mainnetTargets)].slice(0, 30);
    console.error(`No Sepolia ERC-7710 in probes; sampling ${uniq.length} Mainnet Circle resources…`);
    mainnetProbes = await mapPool(uniq, PROBE_CONCURRENCY, async (endpoint) => {
      const result = await probeEndpoint(endpoint, {
        reason: "circle-discovery-mainnet",
      });
      return {
        ...result,
        independent: true,
        category: classifySellerCategory({
          probe: result,
          independent: true,
          isFixture: false,
        }),
      };
    });
    writeJson("unpaid-probes-mainnet.json", {
      mode: "SAFE_UNPAID_HTTP_ONLY / MAINNET_READ_ONLY",
      probed: mainnetProbes.length,
      results: mainnetProbes,
    });
  }

  const catalog = loadAgentHireCatalogKeys();
  const registryIds = new Set(agents.map((a) => a.agentId));
  const catalogSepolia = new Set(catalog.sepoliaAgentIds);
  const missingFromCatalog = [...registryIds]
    .filter((id) => !catalogSepolia.has(id))
    .sort((a, b) => Number(a) - Number(b));
  const catalogMissingOnChain = [...catalogSepolia].filter(
    (id) => !registryIds.has(id),
  );
  writeJson("catalog-crosscheck.json", {
    catalogSources: catalog.paths,
    catalogSepoliaAgentIds: catalog.sepoliaAgentIds.length,
    registryDistinctAgents: registryIds.size,
    registryAgentsMissingFromCatalog: missingFromCatalog.length,
    catalogIdsNotInEnumeration: catalogMissingOnChain,
    sampleMissingFromCatalog: missingFromCatalog.slice(0, 50),
    refreshProcessProposal: [
      "Periodic Blockscout/on-chain enumeration snapshot into a staging catalog",
      "Re-resolve CURRENT tokenURI/metadata; never trust registration-time URI alone",
      "Diff x402Support claims and service endpoints vs last snapshot",
      "Run capped unpaid 402 probes on new/changed endpoints only",
      "Promote to production catalog only after human review — do not auto-merge",
    ],
    productionCatalogUpdated: false,
  });

  // Funnel accounting
  const valid402 = probes.filter((p) => p.status === "http402");
  const erc7710Ads = valid402.filter((p) =>
    (p.methods ?? []).includes("erc7710"),
  );
  const catA = probes.filter((p) => p.category === "A");
  const methodDist = {};
  for (const p of valid402) {
    for (const m of p.methods ?? ["missing-or-unknown"]) {
      methodDist[m] = (methodDist[m] ?? 0) + 1;
    }
  }

  const funnel = {
    "1_official_sepolia_registry_agents_enumerated": agents.length,
    "2_with_resolvable_metadata": withMeta.length,
    "3_advertising_at_least_one_service": withServices.length,
    "4_unique_service_endpoints": endpointSet.size,
    "5_eligible_for_safe_unpaid_probing": deduped.filter((t) => {
      try {
        assertSafeUrl(t.endpoint);
        return true;
      } catch {
        return false;
      }
    }).length,
    "6_actually_probed": probes.length,
    "7_returning_valid_402": valid402.length,
    "8_advertising_erc7710": erc7710Ads.length,
    "9_independently_operated_compatible_sellers_category_A": catA.length,
    "10_previously_documented_verified_complete_erc7710_settlements": 0,
    percentages: {
      metadataOfEnumerated: withMeta.length / Math.max(agents.length, 1),
      servicesOfEnumerated: withServices.length / Math.max(agents.length, 1),
      probedOfEligible:
        probes.length /
        Math.max(
          deduped.filter((t) => {
            try {
              assertSafeUrl(t.endpoint);
              return true;
            } catch {
              return false;
            }
          }).length,
          1,
        ),
      erc7710OfValid402: erc7710Ads.length / Math.max(valid402.length, 1),
    },
    probeFailures: {
      timeout: probes.filter((p) => p.status === "timeout").length,
      unreachable: probes.filter((p) => p.status === "unreachable").length,
      unsafe: probes.filter((p) => p.status === "unsafeDestination").length,
      authRequired: probes.filter((p) => p.status === "authRequired").length,
      non402: probes.filter((p) => p.status === "non402").length,
      redirectRejected: probes.filter((p) => p.status === "redirectRejected")
        .length,
    },
    untestedEndpoints: Math.max(0, deduped.length - probes.length),
    circleSepoliaListedAccepts: circleSepoliaAnalysis.networkAccepts.length,
    circleSepoliaListedErc7710:
      circleSepoliaAnalysis.methodCounts["erc7710"] ?? 0,
    paymentMethodDistributionAmongProbed402s: methodDist,
    mainnetErc7710Probes: mainnetProbes.filter(
      (p) => p.status === "http402" && (p.methods ?? []).includes("erc7710"),
    ).length,
  };
  writeJson("coverage-funnel.json", funnel);

  writeJson("no-public-ops.json", {
    ownerSignatures: 0,
    publicWrites: 0,
    funding: 0,
    x402Settlement: 0,
    paidOpenAI: 0,
    merge: 0,
    push: 0,
    sellerWalletsCreated: 0,
    sessionDelegatesCreated: 0,
  });

  const shortlist = {
    categoryA_sepolia: catA,
    categoryB_candidates: probes.filter((p) => p.category === "B"),
    categoryC_otherMethods: probes.filter((p) => p.category === "C"),
    bestSepoliaCandidate: catA[0] ?? null,
    decisionBranch:
      catA.length > 0
        ? "COMPATIBLE_INDEPENDENT_SEPOLIA_SELLER_VERIFIED"
        : mainnetProbes.some(
              (p) =>
                p.status === "http402" && (p.methods ?? []).includes("erc7710"),
            )
          ? "ONLY_MAINNET_ERC7710_CANDIDATES"
          : "NONE_VERIFIED",
  };
  writeJson("compatibility-shortlist.json", shortlist);

  console.error(
    JSON.stringify(
      {
        agents: agents.length,
        probed: probes.length,
        valid402: valid402.length,
        erc7710: erc7710Ads.length,
        categoryA: catA.length,
        decision: shortlist.decisionBranch,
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
