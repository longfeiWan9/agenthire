/**
 * D15.3-B1 — Local Anvil + MetaMask Delegation Framework + mock USDC + Hybrid SA.
 * Uses kit `deploySmartAccountsEnvironment` (documented DF artifacts/bytecode).
 */

import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  Implementation,
  toMetaMaskSmartAccount,
  type SmartAccountsEnvironment,
} from "@metamask/smart-accounts-kit";
import {
  deploySmartAccountsEnvironment,
  overrideDeployedEnvironment,
} from "@metamask/smart-accounts-kit/utils";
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
  LAB_DEFAULT_ANVIL_PORT,
  LAB_DELEGATE_PRIVATE_KEY,
  LAB_FACILITATOR_PRIVATE_KEY,
  LAB_FRAMEWORK_VERSION,
  LAB_MODE,
  LAB_NETWORK,
  LAB_OWNER_PRIVATE_KEY,
  LAB_PAY_TO,
} from "./constants.ts";
import type { LabEnvironmentHandles, LabWallet } from "./types.ts";

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

export async function startLabAnvil(
  port = LAB_DEFAULT_ANVIL_PORT,
): Promise<{ readonly rpcUrl: string; readonly process: ChildProcess }> {
  const rpcUrl = `http://127.0.0.1:${port}`;
  const child = spawn(
    "anvil",
    ["--port", String(port), "--chain-id", "31337", "--silent"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  for (let i = 0; i < 50; i++) {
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
      if (res.ok) return { rpcUrl, process: child };
    } catch {
      /* retry */
    }
    await sleep(100);
  }
  child.kill("SIGTERM");
  throw new Error(`lab anvil failed to start on ${rpcUrl}`);
}

export async function stopLabAnvil(child: ChildProcess | null): Promise<void> {
  if (!child || child.killed) return;
  child.kill("SIGTERM");
  await sleep(150);
}

function loadMockErc20Artifact(): {
  abi: readonly unknown[];
  bytecode: Hex;
} {
  const path = join(
    process.cwd(),
    "contracts/out/MockERC20.sol/MockERC20.json",
  );
  const json = JSON.parse(readFileSync(path, "utf8")) as {
    abi: unknown[];
    bytecode: { object: string };
  };
  return {
    abi: json.abi,
    bytecode: json.bytecode.object as Hex,
  };
}

export async function bootstrapErc7710LabEnvironment(input?: {
  readonly port?: number;
  readonly existingRpcUrl?: string;
  readonly payTo?: Address;
}): Promise<LabEnvironmentHandles> {
  let anvil: ChildProcess | null = null;
  let rpcUrl = input?.existingRpcUrl;
  if (!rpcUrl) {
    const started = await startLabAnvil(input?.port ?? LAB_DEFAULT_ANVIL_PORT);
    anvil = started.process;
    rpcUrl = started.rpcUrl;
  }

  const ownerAccount = privateKeyToAccount(LAB_OWNER_PRIVATE_KEY);
  const delegateAccount = privateKeyToAccount(LAB_DELEGATE_PRIVATE_KEY);
  const facilitatorAccount = privateKeyToAccount(LAB_FACILITATOR_PRIVATE_KEY);

  const publicClient = createPublicClient({
    chain: foundry,
    transport: http(rpcUrl),
  });
  const ownerWallet: LabWallet = createWalletClient({
    account: ownerAccount,
    chain: foundry,
    transport: http(rpcUrl),
  });
  const facilitatorWallet: LabWallet = createWalletClient({
    account: facilitatorAccount,
    chain: foundry,
    transport: http(rpcUrl),
  });

  const environment: SmartAccountsEnvironment =
    await deploySmartAccountsEnvironment(ownerWallet, publicClient, foundry);
  overrideDeployedEnvironment(
    foundry.id,
    LAB_FRAMEWORK_VERSION,
    environment,
  );

  const tokenArt = loadMockErc20Artifact();
  const tokenHash = await ownerWallet.deployContract({
    abi: tokenArt.abi as never,
    bytecode: tokenArt.bytecode,
    args: ["Mock USDC", "USDC", 6],
  });
  const tokenReceipt = await publicClient.waitForTransactionReceipt({
    hash: tokenHash,
  });
  const token = getAddress(tokenReceipt.contractAddress!);

  const smartAccount = await toMetaMaskSmartAccount({
    client: publicClient,
    implementation: Implementation.Hybrid,
    deployParams: [ownerAccount.address, [], [], []],
    deploySalt: "0x",
    signer: { account: ownerAccount },
    environment,
  });

  const existingCode = await publicClient.getBytecode({
    address: smartAccount.address,
  });
  if (!existingCode || existingCode === "0x") {
    const { factory, factoryData } = await smartAccount.getFactoryArgs();
    if (!factory || !factoryData) {
      throw new Error("Hybrid smart account factory args missing");
    }
    const deployHash = await ownerWallet.sendTransaction({
      to: factory,
      data: factoryData,
    });
    await publicClient.waitForTransactionReceipt({ hash: deployHash });
  }

  // Gas for SA-originated ops if needed; tokens are custody on the SA.
  const fundEth = await ownerWallet.sendTransaction({
    to: smartAccount.address,
    value: 10n ** 18n,
  });
  await publicClient.waitForTransactionReceipt({ hash: fundEth });

  const mintHash = await ownerWallet.writeContract({
    address: token,
    abi: tokenArt.abi as never,
    functionName: "mint",
    args: [smartAccount.address, 1_000_000_000n],
  });
  await publicClient.waitForTransactionReceipt({ hash: mintHash });

  return {
    mode: LAB_MODE,
    rpcUrl,
    chainId: foundry.id,
    network: LAB_NETWORK,
    frameworkVersion: LAB_FRAMEWORK_VERSION,
    environment,
    owner: getAddress(ownerAccount.address),
    delegate: getAddress(delegateAccount.address),
    facilitator: getAddress(facilitatorAccount.address),
    payTo: getAddress(input?.payTo ?? LAB_PAY_TO),
    token,
    smartAccountAddress: getAddress(smartAccount.address),
    smartAccount,
    publicClient,
    ownerWallet,
    delegateAccount,
    facilitatorWallet,
    anvil,
    mockErc20Abi: tokenArt.abi,
  };
}

export async function readTokenBalance(
  handles: LabEnvironmentHandles,
  who: Address,
): Promise<bigint> {
  return handles.publicClient.readContract({
    address: handles.token,
    abi: handles.mockErc20Abi as never,
    functionName: "balanceOf",
    args: [who],
  }) as Promise<bigint>;
}
