/** D18.2 C1 — read-only RPC readiness (eth_chainId, eth_blockNumber, eth_getCode, eth_call). No keys, no txs. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { IDENTITY_REGISTRY_ADDRESSES } from "../config/chains.ts";
import { DEFAULT_BASE_MAINNET_RPC_URL, DEFAULT_BASE_SEPOLIA_RPC_URL } from "../config/rpc.ts";
import { APPROVED_USDC_BY_NETWORK } from "../x402/challenge-types.ts";

async function rpc(url: string, method: string, params: unknown[]) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(12000) });
  const j = (await res.json()) as { result?: string; error?: unknown };
  return j.result ?? `error:${JSON.stringify(j.error)}`;
}
const nets = [
  { name: "Base Mainnet", caip2: "eip155:8453", expectChain: 8453, url: process.env.BASE_MAINNET_RPC_URL ? "(env override)" : DEFAULT_BASE_MAINNET_RPC_URL, rpc: process.env.BASE_MAINNET_RPC_URL ?? DEFAULT_BASE_MAINNET_RPC_URL, registry: IDENTITY_REGISTRY_ADDRESSES.baseMainnet },
  { name: "Base Sepolia", caip2: "eip155:84532", expectChain: 84532, url: process.env.BASE_SEPOLIA_RPC_URL ? "(env override)" : DEFAULT_BASE_SEPOLIA_RPC_URL, rpc: process.env.BASE_SEPOLIA_RPC_URL ?? DEFAULT_BASE_SEPOLIA_RPC_URL, registry: IDENTITY_REGISTRY_ADDRESSES.baseSepolia },
];
const out: unknown[] = [];
for (const n of nets) {
  const usdc = (APPROVED_USDC_BY_NETWORK as Record<string, string>)[n.caip2];
  const chainId = parseInt(await rpc(n.rpc, "eth_chainId", []), 16);
  const block = parseInt(await rpc(n.rpc, "eth_blockNumber", []), 16);
  const regCode = await rpc(n.rpc, "eth_getCode", [n.registry, "latest"]);
  const usdcCode = await rpc(n.rpc, "eth_getCode", [usdc, "latest"]);
  const decimals = await rpc(n.rpc, "eth_call", [{ to: usdc, data: "0x313ce567" }, "latest"]);
  out.push({ network: n.name, caip2: n.caip2, rpcHost: n.url, chainIdMatches: chainId === n.expectChain, chainId, latestBlock: block, registryAddress: n.registry, registryHasCode: regCode.length > 4, usdcAddress: usdc, usdcHasCode: usdcCode.length > 4, usdcDecimals: parseInt(decimals, 16) });
}
const dir = join(process.cwd(), "docs/day18/evidence/c1-network");
mkdirSync(dir, { recursive: true });
const doc = { capturedAtIso: new Date().toISOString(), results: out };
writeFileSync(join(dir, "d18-rpc-readiness.json"), JSON.stringify(doc, null, 2));
console.log(JSON.stringify(doc, null, 2));
