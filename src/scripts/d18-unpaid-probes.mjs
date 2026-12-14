/** D18.2 C3 — fresh unpaid x402 probes. No PAYMENT-SIGNATURE header, no wallet, no payment. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const probes = [
  { id: "agent402-json-validate", method: "POST", url: "https://agent402.tools/api/json-validate", body: { data: { a: 1 }, schema: { type: "object" } } },
  { id: "quickintel-token-scan", method: "GET", url: "https://x402.quickintel.io/v1/scan/full?chain=base&address=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
  { id: "quicknode-sepolia-rpc", method: "POST", url: "https://x402.quicknode.com/0g-galileo/", body: { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] } },
  { id: "pga-wallet-facts", method: "GET", url: "https://audit-site-web.pga-agent.fr/api/base-wallet-facts?address=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913&network=base" },
  { id: "sys84-trade-signal-post", method: "POST", url: "https://api.sys84.org/trade-signal", body: { symbol: "ETH", chain: "base" } },
  { id: "sys84-trade-signal-get", method: "GET", url: "https://api.sys84.org/trade-signal?symbol=ETH&chain=base" },
  { id: "agentkoin-notarize", method: "POST", url: "https://testnet.agentcoinhq.com/v1/notarize", body: { sha256: "0".repeat(64) } },
];
function parseAccepts(status, headers, text) {
  let doc = null;
  try { doc = JSON.parse(text); } catch {}
  const hdr = headers.get("payment-required");
  if (!doc?.accepts && hdr) { try { doc = JSON.parse(Buffer.from(hdr, "base64").toString("utf8")); } catch {} }
  const a = doc?.accepts?.[0];
  if (!a) return null;
  const sameNet = (doc.accepts ?? []).filter((x) => x.network === a.network && (x.extra?.name ?? "") !== "GatewayWalletBatched");
  return { optionsOnThisNetwork: sameNet.map((x) => x.amount ?? x.maxAmountRequired), x402Version: doc.x402Version ?? null, scheme: a.scheme ?? null, network: a.network ?? null, amountAtomic: a.amount ?? a.maxAmountRequired ?? null, asset: a.asset ?? null, payTo: a.payTo ?? null, maxTimeoutSeconds: a.maxTimeoutSeconds ?? null };
}
const results = [];
for (const p of probes) {
  const started = Date.now();
  try {
    const res = await fetch(p.url, { method: p.method, headers: p.body ? { "content-type": "application/json" } : {}, body: p.body ? JSON.stringify(p.body) : undefined, signal: AbortSignal.timeout(10000), redirect: "manual" });
    const text = (await res.text()).slice(0, 6000);
    results.push({ id: p.id, method: p.method, url: p.url.split("?")[0], status: res.status, ms: Date.now() - started, accept: res.status === 402 ? parseAccepts(res.status, res.headers, text) : null, bodyPreview: res.status === 402 ? undefined : text.slice(0, 160) });
  } catch (e) {
    results.push({ id: p.id, method: p.method, url: p.url.split("?")[0], error: String(e).slice(0, 120) });
  }
}
const doc = { capturedAtIso: new Date().toISOString(), note: "Unpaid probes only: no payment header, no wallet, no signature.", results };
const dir = join(process.cwd(), "docs/day18/evidence/c3-readiness");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "d18-unpaid-probes.json"), JSON.stringify(doc, null, 2));
console.log(JSON.stringify(doc, null, 2));
