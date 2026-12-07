/**
 * D14.2/D14.3 — Process-local anvil + spending stack for PO browser QA.
 * LOCAL_ANVIL_ONLY / NO_PUBLIC_NETWORK / FOUNDATION_TEST_KEYS_ONLY
 *
 * Keeps LocalChainHandles in-process so ordinary UI can create/update/revoke
 * policies and settle autonomous demo hires without a terminal between steps.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  type Address,
  type Hex,
  createPublicClient,
  createWalletClient,
  getAddress,
  http,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import {
  LOCAL_ANVIL_DELEGATE_PRIVATE_KEY,
  createConstrainedDelegateSigner,
} from "./constrained-delegate-signer.ts";
import {
  DEFAULT_LOCAL_ANVIL_PORT,
  LOCAL_ANVIL_OWNER_PRIVATE_KEY,
  LOCAL_CHAIN_LABEL,
  createOnChainSpendingPolicy,
  deployLocalSpendingStack,
  readSpendingPolicy,
  revokeOnChainPolicy,
  startLocalAnvil,
  type LocalChainHandles,
} from "./local-chain.ts";
import { MOCK_ERC20_ABI } from "./abis.ts";
import type { SpendingPolicyView } from "./types.ts";

export const LOCAL_DEMO_RUNTIME_LABEL =
  "LOCAL_DEMO_RUNTIME / ANVIL_TEST_KEYS_ONLY / NO_PO_REAL_KEY" as const;

export type LocalDemoStackSnapshot = {
  readonly label: typeof LOCAL_CHAIN_LABEL;
  readonly rpcUrl: string;
  readonly chainId: number;
  readonly owner: Address;
  readonly delegate: Address;
  readonly payTo: Address;
  readonly token: Address;
  readonly manager: Address;
};

type DurableStackFile = LocalDemoStackSnapshot & {
  readonly updatedAtIso: string;
};

let handlesPromise: Promise<LocalChainHandles> | null = null;
let handles: LocalChainHandles | null = null;

function durableDir(): string {
  return join(process.cwd(), "docs/day14/evidence/d142-d143/durable");
}

export function localDemoStackPath(dir?: string): string {
  return join(dir ?? durableDir(), "local-demo-stack.json");
}

function writeStackSnapshot(h: LocalChainHandles, dir?: string): void {
  const path = localDemoStackPath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const body: DurableStackFile = {
    label: h.label,
    rpcUrl: h.rpcUrl,
    chainId: h.chainId,
    owner: h.owner,
    delegate: h.delegate,
    payTo: h.payTo,
    token: h.token,
    manager: h.manager,
    updatedAtIso: new Date().toISOString(),
  };
  writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`, "utf8");
}

function readStackSnapshot(dir?: string): DurableStackFile | null {
  const path = localDemoStackPath(dir);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as DurableStackFile;
  } catch {
    return null;
  }
}

async function rpcAlive(rpcUrl: string): Promise<boolean> {
  try {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_chainId",
        params: [],
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function hasCode(
  rpcUrl: string,
  address: Address,
): Promise<boolean> {
  const client = createPublicClient({
    chain: foundry,
    transport: http(rpcUrl),
  });
  const code = await client.getBytecode({ address });
  return Boolean(code && code !== "0x");
}

async function reconnectFromSnapshot(
  snap: DurableStackFile,
): Promise<LocalChainHandles | null> {
  if (!(await rpcAlive(snap.rpcUrl))) return null;
  if (!(await hasCode(snap.rpcUrl, snap.manager))) return null;
  if (!(await hasCode(snap.rpcUrl, snap.token))) return null;

  const ownerAccount = privateKeyToAccount(LOCAL_ANVIL_OWNER_PRIVATE_KEY);
  const facilitatorAccount = privateKeyToAccount(LOCAL_ANVIL_DELEGATE_PRIVATE_KEY);
  const delegateSigner = createConstrainedDelegateSigner({
    AGENTHIRE_DELEGATE_PRIVATE_KEY: LOCAL_ANVIL_DELEGATE_PRIVATE_KEY,
  });
  const publicClient = createPublicClient({
    chain: foundry,
    transport: http(snap.rpcUrl),
  });
  const ownerWallet = createWalletClient({
    account: ownerAccount,
    chain: foundry,
    transport: http(snap.rpcUrl),
  });
  const facilitatorWallet = createWalletClient({
    account: facilitatorAccount,
    chain: foundry,
    transport: http(snap.rpcUrl),
  });

  return {
    label: LOCAL_CHAIN_LABEL,
    rpcUrl: snap.rpcUrl,
    chainId: snap.chainId,
    owner: getAddress(snap.owner),
    delegate: getAddress(snap.delegate),
    payTo: getAddress(snap.payTo),
    token: getAddress(snap.token),
    manager: getAddress(snap.manager),
    publicClient,
    ownerWallet,
    facilitatorWallet,
    delegateSigner,
    anvil: null,
  };
}

async function bootstrapFresh(port: number): Promise<LocalChainHandles> {
  const rpcUrl = `http://127.0.0.1:${port}`;
  let anvilProc: LocalChainHandles["anvil"] = null;
  if (!(await rpcAlive(rpcUrl))) {
    const started = await startLocalAnvil(port);
    anvilProc = started.process;
  }
  const h = await deployLocalSpendingStack({ existingRpcUrl: rpcUrl });
  // Retain anvil child when we started it so GC does not orphan management.
  if (anvilProc) {
    (h as { anvil: LocalChainHandles["anvil"] }).anvil = anvilProc;
  }
  writeStackSnapshot(h);
  // Also mirror deploy-addresses for evidence continuity.
  const evidence = join(
    process.cwd(),
    "docs/day14/evidence/d142-d143/deploy-addresses.json",
  );
  mkdirSync(dirname(evidence), { recursive: true });
  writeFileSync(
    evidence,
    `${JSON.stringify(
      {
        token: h.token,
        manager: h.manager,
        owner: h.owner,
        delegate: h.delegate,
        payTo: h.payTo,
        rpcUrl: h.rpcUrl,
        chainId: h.chainId,
        label: h.label,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  return h;
}

/**
 * Ensure local anvil + MockERC20 + SpendingPolicyDelegationManager are ready.
 * Reuses durable stack when anvil + code are still present.
 */
export async function ensureLocalDemoRuntime(input?: {
  readonly port?: number;
}): Promise<LocalChainHandles> {
  if (handles) return handles;
  if (handlesPromise) return handlesPromise;

  handlesPromise = (async () => {
    const port = input?.port ?? DEFAULT_LOCAL_ANVIL_PORT;
    const snap = readStackSnapshot();
    if (snap) {
      const reused = await reconnectFromSnapshot(snap);
      if (reused) {
        handles = reused;
        return reused;
      }
    }
    const fresh = await bootstrapFresh(port);
    handles = fresh;
    return fresh;
  })();

  try {
    return await handlesPromise;
  } catch (err) {
    handlesPromise = null;
    handles = null;
    throw err;
  }
}

export function getLocalDemoHandlesOrNull(): LocalChainHandles | null {
  return handles;
}

export function snapshotLocalDemoStack(
  h: LocalChainHandles,
): LocalDemoStackSnapshot {
  return {
    label: h.label,
    rpcUrl: h.rpcUrl,
    chainId: h.chainId,
    owner: h.owner,
    delegate: h.delegate,
    payTo: h.payTo,
    token: h.token,
    manager: h.manager,
  };
}

export async function createLocalDemoPolicy(input: {
  readonly maxPerPaymentAtomic: bigint;
  readonly aggregateCeilingAtomic: bigint;
  readonly ttlSeconds?: number;
}): Promise<{
  readonly handles: LocalChainHandles;
  readonly policy: SpendingPolicyView;
}> {
  const h = await ensureLocalDemoRuntime();
  const policy = await createOnChainSpendingPolicy(h, input);
  return { handles: h, policy };
}

export async function revokeLocalDemoPolicy(
  policyId: Hex,
): Promise<{
  readonly handles: LocalChainHandles;
  readonly policy: SpendingPolicyView;
  readonly txHash: Hex;
}> {
  const h = await ensureLocalDemoRuntime();
  const txHash = await revokeOnChainPolicy(h, policyId);
  const policy = await readSpendingPolicy(h, policyId);
  return { handles: h, policy, txHash };
}

/** Replace active policy with a new budget (contract has no in-place update). */
export async function updateLocalDemoBudget(input: {
  readonly previousPolicyId?: Hex | null;
  readonly maxPerPaymentAtomic: bigint;
  readonly aggregateCeilingAtomic: bigint;
  readonly ttlSeconds?: number;
}): Promise<{
  readonly handles: LocalChainHandles;
  readonly policy: SpendingPolicyView;
  readonly revokedPrevious: boolean;
}> {
  const h = await ensureLocalDemoRuntime();
  let revokedPrevious = false;
  if (input.previousPolicyId) {
    try {
      const current = await readSpendingPolicy(h, input.previousPolicyId);
      if (current.active) {
        await revokeOnChainPolicy(h, input.previousPolicyId);
        revokedPrevious = true;
      }
    } catch {
      /* previous may be stale / missing — continue with create */
    }
  }
  const policy = await createOnChainSpendingPolicy(h, {
    maxPerPaymentAtomic: input.maxPerPaymentAtomic,
    aggregateCeilingAtomic: input.aggregateCeilingAtomic,
    ttlSeconds: input.ttlSeconds,
  });
  return { handles: h, policy, revokedPrevious };
}

export async function refreshLocalDemoPolicy(
  policyId: Hex,
): Promise<SpendingPolicyView> {
  const h = await ensureLocalDemoRuntime();
  return readSpendingPolicy(h, policyId);
}

export async function ownerLocalUsdcBalance(): Promise<string> {
  const h = await ensureLocalDemoRuntime();
  const bal = await h.publicClient.readContract({
    address: h.token,
    abi: MOCK_ERC20_ABI,
    functionName: "balanceOf",
    args: [h.owner],
  });
  return (bal as bigint).toString();
}
