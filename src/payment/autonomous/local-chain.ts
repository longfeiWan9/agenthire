/**
 * D14.2 — Local anvil deploy + policy helpers for SpendingPolicyDelegationManager.
 * LOCAL_ANVIL_ONLY / NO_PUBLIC_NETWORK / uses Foundry Account #0+#1 only.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  getAddress,
  http,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";

type LocalWallet = WalletClient<Transport, Chain, Account>;
import { MOCK_ERC20_ABI, SPENDING_POLICY_MANAGER_ABI } from "./abis.ts";
import {
  LOCAL_ANVIL_DELEGATE_PRIVATE_KEY,
  createConstrainedDelegateSigner,
  newRedeemNonce,
  type ConstrainedDelegateSigner,
} from "./constrained-delegate-signer.ts";
import type { SpendingPolicyView } from "./types.ts";
import { enrichLocalDemoPolicyView } from "./policy-view-model.ts";

/** Anvil Account #0 — public Foundry test key. Local demo owner only. */
export const LOCAL_ANVIL_OWNER_PRIVATE_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as const;

export const LOCAL_CHAIN_LABEL =
  "LOCAL_ANVIL / NO_PUBLIC_NETWORK / FOUNDATION_TEST_KEYS_ONLY" as const;

export const DEFAULT_LOCAL_ANVIL_PORT = 8555;

export type LocalChainHandles = {
  readonly label: typeof LOCAL_CHAIN_LABEL;
  readonly rpcUrl: string;
  readonly chainId: number;
  readonly owner: Address;
  readonly delegate: Address;
  readonly payTo: Address;
  readonly token: Address;
  readonly manager: Address;
  readonly publicClient: PublicClient;
  readonly ownerWallet: LocalWallet;
  readonly facilitatorWallet: LocalWallet;
  readonly delegateSigner: ConstrainedDelegateSigner;
  readonly anvil: ChildProcess | null;
};

function artifact(name: string): { abi: unknown; bytecode: Hex } {
  const path = join(
    process.cwd(),
    "contracts/out",
    `${name}.sol`,
    `${name}.json`,
  );
  const json = JSON.parse(readFileSync(path, "utf8")) as {
    abi: unknown;
    bytecode: { object: string };
  };
  return {
    abi: json.abi,
    bytecode: json.bytecode.object as Hex,
  };
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

export async function startLocalAnvil(port = DEFAULT_LOCAL_ANVIL_PORT): Promise<{
  readonly rpcUrl: string;
  readonly process: ChildProcess;
}> {
  const rpcUrl = `http://127.0.0.1:${port}`;
  const child = spawn(
    "anvil",
    ["--port", String(port), "--chain-id", "31337", "--silent"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  for (let i = 0; i < 40; i++) {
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
      if (res.ok) {
        return { rpcUrl, process: child };
      }
    } catch {
      /* retry */
    }
    await sleep(100);
  }
  child.kill("SIGTERM");
  throw new Error(`anvil failed to start on ${rpcUrl}`);
}

export async function stopLocalAnvil(child: ChildProcess | null): Promise<void> {
  if (!child || child.killed) return;
  child.kill("SIGTERM");
  await sleep(100);
}

export async function deployLocalSpendingStack(input?: {
  readonly port?: number;
  readonly existingRpcUrl?: string;
  readonly payTo?: Address;
}): Promise<LocalChainHandles> {
  let anvil: ChildProcess | null = null;
  let rpcUrl = input?.existingRpcUrl;
  if (!rpcUrl) {
    const started = await startLocalAnvil(input?.port ?? DEFAULT_LOCAL_ANVIL_PORT);
    anvil = started.process;
    rpcUrl = started.rpcUrl;
  }

  const ownerAccount = privateKeyToAccount(LOCAL_ANVIL_OWNER_PRIVATE_KEY);
  const facilitatorAccount = privateKeyToAccount(LOCAL_ANVIL_DELEGATE_PRIVATE_KEY);
  const delegateSigner = createConstrainedDelegateSigner({
    AGENTHIRE_DELEGATE_PRIVATE_KEY: LOCAL_ANVIL_DELEGATE_PRIVATE_KEY,
  });

  const publicClient = createPublicClient({
    chain: foundry,
    transport: http(rpcUrl),
  });
  const ownerWallet: LocalWallet = createWalletClient({
    account: ownerAccount,
    chain: foundry,
    transport: http(rpcUrl),
  });
  const facilitatorWallet: LocalWallet = createWalletClient({
    account: facilitatorAccount,
    chain: foundry,
    transport: http(rpcUrl),
  });

  const tokenArt = artifact("MockERC20");
  const mgrArt = artifact("SpendingPolicyDelegationManager");

  const tokenHash = await ownerWallet.deployContract({
    abi: tokenArt.abi as typeof MOCK_ERC20_ABI,
    bytecode: tokenArt.bytecode,
    args: ["Local USDC", "USDC", 6],
  });
  const tokenReceipt = await publicClient.waitForTransactionReceipt({
    hash: tokenHash,
  });
  const token = getAddress(tokenReceipt.contractAddress!);

  const mgrHash = await ownerWallet.deployContract({
    abi: mgrArt.abi as typeof SPENDING_POLICY_MANAGER_ABI,
    bytecode: mgrArt.bytecode,
    args: [],
  });
  const mgrReceipt = await publicClient.waitForTransactionReceipt({
    hash: mgrHash,
  });
  const manager = getAddress(mgrReceipt.contractAddress!);

  const payTo = getAddress(
    input?.payTo ?? "0x00000000000000000000000000000000000000A4",
  );

  // Fund owner with 1000 local USDC and approve manager.
  const mintHash = await ownerWallet.writeContract({
    address: token,
    abi: MOCK_ERC20_ABI,
    functionName: "mint",
    args: [ownerAccount.address, 1_000_000_000n],
  });
  await publicClient.waitForTransactionReceipt({ hash: mintHash });

  const approveHash = await ownerWallet.writeContract({
    address: token,
    abi: MOCK_ERC20_ABI,
    functionName: "approve",
    args: [manager, 2n ** 256n - 1n],
  });
  await publicClient.waitForTransactionReceipt({ hash: approveHash });

  return {
    label: LOCAL_CHAIN_LABEL,
    rpcUrl,
    chainId: foundry.id,
    owner: getAddress(ownerAccount.address),
    delegate: delegateSigner.address,
    payTo,
    token,
    manager,
    publicClient,
    ownerWallet,
    facilitatorWallet,
    delegateSigner,
    anvil,
  };
}

export async function createOnChainSpendingPolicy(
  handles: LocalChainHandles,
  input: {
    readonly maxPerPaymentAtomic: bigint;
    readonly aggregateCeilingAtomic: bigint;
    readonly ttlSeconds?: number;
  },
): Promise<SpendingPolicyView> {
  const expiresAt = BigInt(
    Math.floor(Date.now() / 1000) + (input.ttlSeconds ?? 3600),
  );
  const hash = await handles.ownerWallet.writeContract({
    address: handles.manager,
    abi: SPENDING_POLICY_MANAGER_ABI,
    functionName: "createPolicy",
    args: [
      handles.delegate,
      handles.token,
      handles.payTo,
      input.maxPerPaymentAtomic,
      input.aggregateCeilingAtomic,
      expiresAt,
    ],
  });
  const receipt = await handles.publicClient.waitForTransactionReceipt({ hash });
  let policyId: Hex | null = null;
  for (const log of receipt.logs) {
    try {
      const decoded = decodeEventLog({
        abi: SPENDING_POLICY_MANAGER_ABI,
        data: log.data,
        topics: log.topics,
      });
      if (decoded.eventName === "PolicyCreated") {
        policyId = decoded.args.policyId as Hex;
        break;
      }
    } catch {
      /* not our event */
    }
  }
  if (!policyId) {
    throw new Error("PolicyCreated event missing");
  }
  return readSpendingPolicy(handles, policyId);
}

export async function readSpendingPolicy(
  handles: LocalChainHandles,
  policyId: Hex,
): Promise<SpendingPolicyView> {
  const row = await handles.publicClient.readContract({
    address: handles.manager,
    abi: SPENDING_POLICY_MANAGER_ABI,
    functionName: "policies",
    args: [policyId],
  });
  const remaining = await handles.publicClient.readContract({
    address: handles.manager,
    abi: SPENDING_POLICY_MANAGER_ABI,
    functionName: "remainingSpend",
    args: [policyId],
  });
  const [
    owner,
    delegate,
    asset,
    allowedPayTo,
    maxPerPayment,
    aggregateCeiling,
    spent,
    expiresAt,
    active,
  ] = row as [
    Address,
    Address,
    Address,
    Address,
    bigint,
    bigint,
    bigint,
    bigint,
    boolean,
  ];
  const base = {
    policyId: policyId as `0x${string}`,
    owner: getAddress(owner),
    delegate: getAddress(delegate),
    asset: getAddress(asset),
    allowedPayTo: getAddress(allowedPayTo),
    maxPerPaymentAtomic: maxPerPayment.toString(),
    aggregateCeilingAtomic: aggregateCeiling.toString(),
    spentAtomic: spent.toString(),
    remainingAtomic: remaining.toString(),
    expiresAt: Number(expiresAt),
    active,
    chainId: handles.chainId,
    managerAddress: handles.manager,
    label: "Local demo — contract-enforced spending policy" as const,
  };
  // Local demo manager is a lifetime aggregate, NOT MetaMask periodic.
  return enrichLocalDemoPolicyView(base);
}

export async function redeemDelegatedPayment(
  handles: LocalChainHandles,
  input: {
    readonly policyId: Hex;
    readonly amountAtomic: bigint;
    readonly payTo?: Address;
  },
): Promise<
  | {
      readonly ok: true;
      readonly txHash: Hex;
      readonly amountAtomic: bigint;
      readonly payTo: Address;
      readonly spentAfter: string;
      readonly remainingAfter: string;
      readonly nonce: Hex;
    }
  | {
      readonly ok: false;
      readonly errorName: string;
      readonly message: string;
      readonly remainingAfter: string;
    }
> {
  const payTo = getAddress(input.payTo ?? handles.payTo);
  const nonce = newRedeemNonce();
  const signed = await handles.delegateSigner.signRedeem({
    policyId: input.policyId,
    payTo,
    amount: input.amountAtomic,
    nonce,
    chainId: handles.chainId,
    verifyingContract: handles.manager,
  });

  try {
    const hash = await handles.facilitatorWallet.writeContract({
      address: handles.manager,
      abi: SPENDING_POLICY_MANAGER_ABI,
      functionName: "redeem",
      args: [
        input.policyId,
        payTo,
        input.amountAtomic,
        nonce,
        signed.v,
        signed.r,
        signed.s,
      ],
    });
    const receipt = await handles.publicClient.waitForTransactionReceipt({
      hash,
    });
    if (receipt.status !== "success") {
      const policy = await readSpendingPolicy(handles, input.policyId);
      return {
        ok: false,
        errorName: "TxReverted",
        message: "redeem transaction reverted",
        remainingAfter: policy.remainingAtomic,
      };
    }
    const policy = await readSpendingPolicy(handles, input.policyId);
    return {
      ok: true,
      txHash: hash,
      amountAtomic: input.amountAtomic,
      payTo,
      spentAfter: policy.spentAtomic,
      remainingAfter: policy.remainingAtomic,
      nonce,
    };
  } catch (err) {
    const policy = await readSpendingPolicy(handles, input.policyId);
    const message = err instanceof Error ? err.message : String(err);
    const errorName = /AggregateCeilingExceeded/i.test(message)
      ? "AggregateCeilingExceeded"
      : /PerPaymentExceeded/i.test(message)
        ? "PerPaymentExceeded"
        : /PayToNotAllowed/i.test(message)
          ? "PayToNotAllowed"
          : /InvalidSignature/i.test(message)
            ? "InvalidSignature"
            : /NonceAlreadyUsed/i.test(message)
              ? "NonceAlreadyUsed"
              : /PolicyInactive/i.test(message)
                ? "PolicyInactive"
                : /PolicyExpired/i.test(message)
                  ? "PolicyExpired"
                  : "RedeemFailed";
    return {
      ok: false,
      errorName,
      message,
      remainingAfter: policy.remainingAtomic,
    };
  }
}

export async function revokeOnChainPolicy(
  handles: LocalChainHandles,
  policyId: Hex,
): Promise<Hex> {
  const hash = await handles.ownerWallet.writeContract({
    address: handles.manager,
    abi: SPENDING_POLICY_MANAGER_ABI,
    functionName: "revokePolicy",
    args: [policyId],
  });
  await handles.publicClient.waitForTransactionReceipt({ hash });
  return hash;
}

export async function tokenBalance(
  handles: LocalChainHandles,
  account: Address,
): Promise<bigint> {
  const bal = await handles.publicClient.readContract({
    address: handles.token,
    abi: MOCK_ERC20_ABI,
    functionName: "balanceOf",
    args: [getAddress(account)],
  });
  return bal as bigint;
}

/** Direct ERC-20 transfer from owner — out-of-band bypass (not AgentHire path). */
export async function directOwnerTokenTransfer(
  handles: LocalChainHandles,
  to: Address,
  amount: bigint,
): Promise<Hex> {
  const hash = await handles.ownerWallet.writeContract({
    address: handles.token,
    abi: MOCK_ERC20_ABI,
    functionName: "transfer",
    args: [getAddress(to), amount],
  });
  await handles.publicClient.waitForTransactionReceipt({ hash });
  return hash;
}
