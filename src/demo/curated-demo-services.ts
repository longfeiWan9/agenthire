/**
 * Curated Final-MVP demo services (not a broad untested catalog).
 * Network labels are explicit — Sepolia autonomous sessions cannot pay Mainnet.
 */

export type CuratedDemoService = {
  readonly id: string;
  readonly title: string;
  readonly purpose: string;
  readonly network: "base-sepolia" | "base-mainnet";
  readonly networkLabel: string;
  readonly endpoint: string;
  readonly paymentCompatible:
    | "manual-mainnet"
    | "autonomous-sepolia"
    | "manual-and-autonomous-sepolia"
    | "unverified";
  readonly qualification: "proven" | "unpaid-compatible" | "unverified";
  readonly friendlyForm?: "quicknode-latest-block" | "agent402-json-validation";
  readonly notes: string;
};

export const CURATED_DEMO_SERVICES: readonly CuratedDemoService[] = [
  {
    id: "quicknode-0g-galileo-latest-block",
    title: "QuickNode — Get latest block number",
    purpose:
      "Read the latest Base Sepolia block via QuickNode’s x402-gated RPC gateway.",
    network: "base-sepolia",
    networkLabel: "Base Sepolia",
    endpoint: "https://x402.quicknode.com/0g-galileo/",
    paymentCompatible: "manual-and-autonomous-sepolia",
    qualification: "proven",
    friendlyForm: "quicknode-latest-block",
    notes:
      "Prior paid EIP-3009 settlement evidence exists for this endpoint at 0.001 USDC. Friendly form builds eth_blockNumber — no raw JSON-RPC required from the user.",
  },
  {
    id: "quicknode-0g-galileo-chain-id",
    title: "QuickNode — Get chain id",
    purpose:
      "Confirm Base Sepolia chain id via the same QuickNode x402 gateway (second demo task, same operator).",
    network: "base-sepolia",
    networkLabel: "Base Sepolia",
    endpoint: "https://x402.quicknode.com/0g-galileo/",
    paymentCompatible: "manual-and-autonomous-sepolia",
    qualification: "unpaid-compatible",
    friendlyForm: "quicknode-latest-block",
    notes:
      "Same independently operated QuickNode seller/endpoint family. Not a second independent seller. eth_chainId body is built by the friendly form.",
  },
  {
    id: "agent402-json-validation",
    title: "Agent402 — JSON Validation",
    purpose: "Validate JSON against a schema (historical Base Mainnet manual hire).",
    network: "base-mainnet",
    networkLabel: "Base Mainnet",
    endpoint: "https://agent402.tools/api/json-validate",
    paymentCompatible: "manual-mainnet",
    qualification: "proven",
    friendlyForm: "agent402-json-validation",
    notes:
      "Historically verified Base MAINNET manual-hire example. Never labeled as a Sepolia seller. A Base Sepolia autonomous session cannot pay it.",
  },
] as const;

export function listCuratedDemoServices(): readonly CuratedDemoService[] {
  // Source-level uniqueness: never return the same service id twice.
  const seen = new Set<string>();
  const out: CuratedDemoService[] = [];
  for (const s of CURATED_DEMO_SERVICES) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    out.push(s);
  }
  return out;
}

export function getCuratedDemoService(
  id: string,
): CuratedDemoService | undefined {
  return listCuratedDemoServices().find((s) => s.id === id);
}

export const HIRE_DEMO_TASK_IDS = [
  "quicknode-0g-galileo-latest-block",
  "quicknode-0g-galileo-chain-id",
  "agent402-json-validation",
] as const;

export type HireDemoTaskId = (typeof HIRE_DEMO_TASK_IDS)[number];

export function isHireDemoTaskId(
  raw: string | undefined,
): raw is HireDemoTaskId {
  return (
    raw === "quicknode-0g-galileo-latest-block" ||
    raw === "quicknode-0g-galileo-chain-id" ||
    raw === "agent402-json-validation"
  );
}

export function buildQuickNodeJsonRpcBody(
  method: "eth_blockNumber" | "eth_chainId",
): { readonly jsonrpc: "2.0"; readonly id: 1; readonly method: string; readonly params: [] } {
  return { jsonrpc: "2.0", id: 1, method, params: [] };
}
