/**
 * D15.3-B1 — Local Anvil + MetaMask Delegation Framework + mock USDC + Hybrid SA.
 * Uses kit `deploySmartAccountsEnvironment` (documented DF artifacts/bytecode).
 */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
  getContractAddress,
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

/**
 * EOA deployment order of `deploySmartAccountsEnvironment` plus the mock token
 * our bootstrap deploys immediately after. Nonce 0 on a fresh lab anvil.
 * SCL_RIP7212 is a linked library and is not part of the environment object.
 */
const LAB_BOOTSTRAP_DEPLOY_STEPS = [
  "SimpleFactory",
  "AllowedCalldataEnforcer",
  "AllowedTargetsEnforcer",
  "AllowedMethodsEnforcer",
  "ApprovalRevocationEnforcer",
  "ArgsEqualityCheckEnforcer",
  "DeployedEnforcer",
  "TimestampEnforcer",
  "BlockNumberEnforcer",
  "LimitedCallsEnforcer",
  "ERC20BalanceChangeEnforcer",
  "ERC20TransferAmountEnforcer",
  "ERC20StreamingEnforcer",
  "ERC721BalanceChangeEnforcer",
  "ERC721TransferEnforcer",
  "ERC1155BalanceChangeEnforcer",
  "IdEnforcer",
  "NonceEnforcer",
  "ValueLteEnforcer",
  "NativeTokenTransferAmountEnforcer",
  "NativeBalanceChangeEnforcer",
  "NativeTokenStreamingEnforcer",
  "OwnershipTransferEnforcer",
  "RedeemerEnforcer",
  "SpecificActionERC20TransferBatchEnforcer",
  "ERC20PeriodTransferEnforcer",
  "NativeTokenPeriodTransferEnforcer",
  "ExactCalldataBatchEnforcer",
  "ExactCalldataEnforcer",
  "ExactExecutionEnforcer",
  "ExactExecutionBatchEnforcer",
  "MultiTokenPeriodEnforcer",
  "DelegationManager",
  "NativeTokenPaymentEnforcer",
  "EntryPoint",
  "SCL_RIP7212",
  "HybridDeleGatorImpl",
  "MultiSigDeleGatorImpl",
  "EIP7702StatelessDeleGatorImpl",
  "MockERC20",
] as const;

type LabEnvironmentSnapshot = {
  readonly rpcUrl: string;
  readonly environment: SmartAccountsEnvironment;
  readonly token: Address;
  readonly smartAccountAddress: Address;
  readonly payTo: Address;
  readonly owner: Address;
  readonly delegate: Address;
  readonly facilitator: Address;
};

function labSnapshotPath(): string {
  return join(
    process.cwd(),
    "docs/day15/evidence/d153c2/durable/lab-environment.json",
  );
}

function environmentFromContracts(
  contracts: Record<string, Address>,
): SmartAccountsEnvironment {
  return {
    DelegationManager: contracts.DelegationManager!,
    EntryPoint: contracts.EntryPoint!,
    SimpleFactory: contracts.SimpleFactory!,
    implementations: {
      MultiSigDeleGatorImpl: contracts.MultiSigDeleGatorImpl!,
      HybridDeleGatorImpl: contracts.HybridDeleGatorImpl!,
      EIP7702StatelessDeleGatorImpl: contracts.EIP7702StatelessDeleGatorImpl!,
    },
    caveatEnforcers: {
      AllowedCalldataEnforcer: contracts.AllowedCalldataEnforcer!,
      AllowedMethodsEnforcer: contracts.AllowedMethodsEnforcer!,
      AllowedTargetsEnforcer: contracts.AllowedTargetsEnforcer!,
      ApprovalRevocationEnforcer: contracts.ApprovalRevocationEnforcer!,
      ArgsEqualityCheckEnforcer: contracts.ArgsEqualityCheckEnforcer!,
      BlockNumberEnforcer: contracts.BlockNumberEnforcer!,
      DeployedEnforcer: contracts.DeployedEnforcer!,
      ERC20BalanceChangeEnforcer: contracts.ERC20BalanceChangeEnforcer!,
      ERC20TransferAmountEnforcer: contracts.ERC20TransferAmountEnforcer!,
      ERC20StreamingEnforcer: contracts.ERC20StreamingEnforcer!,
      ERC721BalanceChangeEnforcer: contracts.ERC721BalanceChangeEnforcer!,
      ERC721TransferEnforcer: contracts.ERC721TransferEnforcer!,
      ERC1155BalanceChangeEnforcer: contracts.ERC1155BalanceChangeEnforcer!,
      IdEnforcer: contracts.IdEnforcer!,
      LimitedCallsEnforcer: contracts.LimitedCallsEnforcer!,
      NonceEnforcer: contracts.NonceEnforcer!,
      TimestampEnforcer: contracts.TimestampEnforcer!,
      ValueLteEnforcer: contracts.ValueLteEnforcer!,
      NativeTokenTransferAmountEnforcer:
        contracts.NativeTokenTransferAmountEnforcer!,
      NativeBalanceChangeEnforcer: contracts.NativeBalanceChangeEnforcer!,
      NativeTokenStreamingEnforcer: contracts.NativeTokenStreamingEnforcer!,
      NativeTokenPaymentEnforcer: contracts.NativeTokenPaymentEnforcer!,
      OwnershipTransferEnforcer: contracts.OwnershipTransferEnforcer!,
      RedeemerEnforcer: contracts.RedeemerEnforcer!,
      SpecificActionERC20TransferBatchEnforcer:
        contracts.SpecificActionERC20TransferBatchEnforcer!,
      ERC20PeriodTransferEnforcer: contracts.ERC20PeriodTransferEnforcer!,
      NativeTokenPeriodTransferEnforcer:
        contracts.NativeTokenPeriodTransferEnforcer!,
      ExactCalldataBatchEnforcer: contracts.ExactCalldataBatchEnforcer!,
      ExactCalldataEnforcer: contracts.ExactCalldataEnforcer!,
      ExactExecutionEnforcer: contracts.ExactExecutionEnforcer!,
      ExactExecutionBatchEnforcer: contracts.ExactExecutionBatchEnforcer!,
      MultiTokenPeriodEnforcer: contracts.MultiTokenPeriodEnforcer!,
    },
  };
}

export function predictLabDeployment(deployer: Address): {
  readonly environment: SmartAccountsEnvironment;
  readonly token: Address;
} {
  const contracts: Record<string, Address> = {};
  let token: Address | null = null;
  LAB_BOOTSTRAP_DEPLOY_STEPS.forEach((name, nonce) => {
    const address = getContractAddress({ from: deployer, nonce: BigInt(nonce) });
    if (name === "MockERC20") token = address;
    else if (name !== "SCL_RIP7212") contracts[name] = address;
  });
  if (!token) throw new Error("predicted mock token address missing");
  return { environment: environmentFromContracts(contracts), token };
}

export function writeLabEnvironmentSnapshot(
  handles: LabEnvironmentHandles,
): void {
  const path = labSnapshotPath();
  mkdirSync(dirname(path), { recursive: true });
  const body: LabEnvironmentSnapshot = {
    rpcUrl: handles.rpcUrl,
    environment: handles.environment,
    token: handles.token,
    smartAccountAddress: handles.smartAccountAddress,
    payTo: handles.payTo,
    owner: handles.owner,
    delegate: handles.delegate,
    facilitator: handles.facilitator,
  };
  writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`, "utf8");
}

function readLabEnvironmentSnapshot(): LabEnvironmentSnapshot | null {
  const path = labSnapshotPath();
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as LabEnvironmentSnapshot;
  } catch {
    return null;
  }
}

async function hasContractCode(
  rpcUrl: string,
  address: Address,
): Promise<boolean> {
  const client = createPublicClient({ chain: foundry, transport: http(rpcUrl) });
  try {
    const code = await client.getBytecode({ address });
    return Boolean(code && code !== "0x");
  } catch {
    return false;
  }
}

export async function reconnectLabHandles(input: {
  readonly rpcUrl: string;
  readonly environment: SmartAccountsEnvironment;
  readonly token: Address;
  readonly smartAccountAddress: Address;
  readonly payTo?: Address;
}): Promise<LabEnvironmentHandles> {
  const ownerAccount = privateKeyToAccount(LAB_OWNER_PRIVATE_KEY);
  const delegateAccount = privateKeyToAccount(LAB_DELEGATE_PRIVATE_KEY);
  const facilitatorAccount = privateKeyToAccount(LAB_FACILITATOR_PRIVATE_KEY);
  const publicClient = createPublicClient({
    chain: foundry,
    transport: http(input.rpcUrl),
  });
  const ownerWallet: LabWallet = createWalletClient({
    account: ownerAccount,
    chain: foundry,
    transport: http(input.rpcUrl),
  });
  const facilitatorWallet: LabWallet = createWalletClient({
    account: facilitatorAccount,
    chain: foundry,
    transport: http(input.rpcUrl),
  });
  overrideDeployedEnvironment(
    foundry.id,
    LAB_FRAMEWORK_VERSION,
    input.environment,
  );
  const smartAccount = await toMetaMaskSmartAccount({
    client: publicClient,
    implementation: Implementation.Hybrid,
    address: getAddress(input.smartAccountAddress),
    signer: { account: ownerAccount },
    environment: input.environment,
  });
  const tokenArt = loadMockErc20Artifact();
  return {
    mode: LAB_MODE,
    rpcUrl: input.rpcUrl,
    chainId: foundry.id,
    network: LAB_NETWORK,
    frameworkVersion: LAB_FRAMEWORK_VERSION,
    environment: input.environment,
    owner: getAddress(ownerAccount.address),
    delegate: getAddress(delegateAccount.address),
    facilitator: getAddress(facilitatorAccount.address),
    payTo: getAddress(input.payTo ?? LAB_PAY_TO),
    token: getAddress(input.token),
    smartAccountAddress: getAddress(input.smartAccountAddress),
    smartAccount,
    publicClient,
    ownerWallet,
    delegateAccount,
    facilitatorWallet,
    anvil: null,
    mockErc20Abi: tokenArt.abi,
  };
}

/** Rejoin a lab anvil that is still running instead of deploying a second stack. */
export async function tryReconnectRunningLab(input?: {
  readonly smartAccountAddress?: Address;
  readonly caveatEnforcers?: readonly Address[];
  readonly payTo?: Address;
  readonly rpcUrl?: string;
}): Promise<LabEnvironmentHandles | null> {
  const rpcUrl =
    input?.rpcUrl ?? `http://127.0.0.1:${LAB_DEFAULT_ANVIL_PORT}`;
  const snapshot = readLabEnvironmentSnapshot();
  if (
    snapshot &&
    snapshot.rpcUrl === rpcUrl &&
    (await hasContractCode(rpcUrl, snapshot.environment.DelegationManager)) &&
    (await hasContractCode(rpcUrl, snapshot.token))
  ) {
    return reconnectLabHandles(snapshot);
  }

  if (!input?.smartAccountAddress) return null;
  const owner = privateKeyToAccount(LAB_OWNER_PRIVATE_KEY).address;
  const predicted = predictLabDeployment(owner);
  const enforcerSet = new Set(
    Object.values(predicted.environment.caveatEnforcers).map((a) =>
      a.toLowerCase(),
    ),
  );
  const caveats = input.caveatEnforcers ?? [];
  if (
    caveats.length > 0 &&
    !caveats.every((a) => enforcerSet.has(a.toLowerCase()))
  ) {
    return null;
  }
  if (!(await hasContractCode(rpcUrl, predicted.environment.DelegationManager))) {
    return null;
  }
  if (!(await hasContractCode(rpcUrl, predicted.token))) return null;
  const handles = await reconnectLabHandles({
    rpcUrl,
    environment: predicted.environment,
    token: predicted.token,
    smartAccountAddress: input.smartAccountAddress,
    payTo: input.payTo,
  });
  writeLabEnvironmentSnapshot(handles);
  return handles;
}
