/**
 * D15.3-D4D-A — Offline ERC-1271 validation on Base Sepolia anvil fork.
 * Uses throwaway Anvil #0 key + same HybridDeleGatorImpl / SimpleFactory.
 * NEVER uses the real owner private key. No public Sepolia writes.
 */
import { createPublicClient, createWalletClient, http, parseAbi, getAddress, hashTypedData } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import {
  Implementation,
  toMetaMaskSmartAccount,
  createDelegation,
  CaveatType,
  getSmartAccountsEnvironment,
} from "@metamask/smart-accounts-kit";
import {
  SIGNABLE_DELEGATION_TYPED_DATA,
  toDelegationStruct,
  hashDelegation,
} from "@metamask/smart-accounts-kit/utils";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const FORK = process.env.D4D_FORK_RPC || "http://127.0.0.1:8549";
const THROWAYAY_PK =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const GATE2_HYBRID_SA = "0xE1589261A29c20Cf4F087Bfa6077b1fffE4d374D";
const GATE2_HYBRID_IMPL = "0x48dBe696A4D990079e039489bA2053B36E8FFEC4";
const GATE2_DELEGATION_MANAGER = "0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3";
const GATE2_OWNER_EOA = "0xBb1631204c8725aB33c5abA778394a12232Ee3F8";
const GATE2_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const ERC1271_MAGIC = "0x1626ba7e";

const throwaway = privateKeyToAccount(THROWAYAY_PK);
const publicClient = createPublicClient({
  chain: baseSepolia,
  transport: http(FORK),
});
const walletClient = createWalletClient({
  account: throwaway,
  chain: baseSepolia,
  transport: http(FORK),
});
const env = getSmartAccountsEnvironment(84532);

const implSlot =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const slot = await publicClient.getStorageAt({
  address: GATE2_HYBRID_SA,
  slot: implSlot,
});
const implOnFork = getAddress(`0x${slot.slice(-40)}`);

const smartAccount = await toMetaMaskSmartAccount({
  client: publicClient,
  implementation: Implementation.Hybrid,
  deployParams: [throwaway.address, [], [], []],
  deploySalt: "0xd4d01",
  signer: { account: throwaway },
  environment: env,
});
const saAddr = getAddress(await smartAccount.getAddress());

const existing = await publicClient.getCode({ address: saAddr });
if (!existing || existing === "0x") {
  const { factory, factoryData } = await smartAccount.getFactoryArgs();
  if (!factory || !factoryData) throw new Error("factory args missing");
  const hash = await walletClient.sendTransaction({
    to: factory,
    data: factoryData,
  });
  await publicClient.waitForTransactionReceipt({ hash });
}

const ownerNow = await publicClient.readContract({
  address: saAddr,
  abi: parseAbi(["function owner() view returns (address)"]),
  functionName: "owner",
});

const now = Math.floor(Date.now() / 1000);
const unsigned = createDelegation({
  environment: env,
  from: saAddr,
  to: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  salt: "0x1",
  scope: {
    type: CaveatType.Erc20PeriodTransfer,
    tokenAddress: GATE2_USDC,
    periodAmount: 3000n,
    periodDuration: 86400,
    startDate: now - 10,
  },
  caveats: [
    {
      type: CaveatType.Timestamp,
      afterThreshold: 0,
      beforeThreshold: now + 3600,
    },
  ],
});

const signature = await smartAccount.signDelegation({
  delegation: unsigned,
  chainId: 84532,
});
const message = toDelegationStruct({ ...unsigned, signature: "0x" });
const typedData = {
  domain: {
    chainId: 84532,
    name: "DelegationManager",
    version: "1",
    verifyingContract: GATE2_DELEGATION_MANAGER,
  },
  types: SIGNABLE_DELEGATION_TYPED_DATA,
  primaryType: "Delegation",
  message,
};
const digest = hashTypedData(typedData);

const isValid = await publicClient.readContract({
  address: saAddr,
  abi: parseAbi([
    "function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)",
  ]),
  functionName: "isValidSignature",
  args: [digest, signature],
});

// Production Hybrid must not accept throwaway signer for Hybrid-as-delegator typed data
const prodMessage = { ...message, delegator: GATE2_HYBRID_SA };
const prodDigest = hashTypedData({ ...typedData, message: prodMessage });
const throwawayProdSig = await throwaway.signTypedData({
  ...typedData,
  message: prodMessage,
});
let prodResult = null;
let prodError = null;
try {
  prodResult = await publicClient.readContract({
    address: GATE2_HYBRID_SA,
    abi: parseAbi([
      "function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)",
    ]),
    functionName: "isValidSignature",
    args: [prodDigest, throwawayProdSig],
  });
} catch (e) {
  prodError = e instanceof Error ? e.message.slice(0, 240) : String(e);
}

const evidence = {
  capturedAtAsiaShanghai: new Date().toLocaleString("en-US", {
    timeZone: "Asia/Shanghai",
  }),
  method:
    "anvil --fork-url Base Sepolia; deploy throwaway-owned Hybrid via same SimpleFactory + HybridDeleGatorImpl; signDelegation; isValidSignature",
  neverUsedRealOwnerKey: true,
  realOwnerEoa: GATE2_OWNER_EOA,
  throwawaySigner: throwaway.address,
  forkHybridDeployed: saAddr,
  forkHybridOwner: getAddress(ownerNow),
  productionHybrid: GATE2_HYBRID_SA,
  productionImplOnFork: implOnFork,
  sameImplAsProduction:
    implOnFork.toLowerCase() === GATE2_HYBRID_IMPL.toLowerCase(),
  verifyingContract: GATE2_DELEGATION_MANAGER,
  typedDataDigest: digest,
  delegationHash: hashDelegation({ ...unsigned, signature }),
  isValidSignatureResult: isValid,
  erc1271MagicExpected: ERC1271_MAGIC,
  erc1271Pass: String(isValid).toLowerCase() === ERC1271_MAGIC,
  productionHybridRejectsThrowawaySig: {
    result: prodResult,
    error: prodError,
    acceptsThrowaway:
      prodResult != null &&
      String(prodResult).toLowerCase() === ERC1271_MAGIC,
    note: "Throwaway signature must NOT validate on production Hybrid (PO is owner).",
  },
  limitation:
    "Could not rewrite production Hybrid owner storage (non-trivial layout). Validated identical HybridDeleGatorImpl + factory path on fork with throwaway owner. Production Hybrid still owned by PO; Gate 2B still requires real owner eth_signTypedData_v4.",
  publicWritesOnSepolia: 0,
  forkOnly: true,
};

const dir = join(process.cwd(), "docs/day15/evidence/d153d4d");
mkdirSync(dir, { recursive: true });
writeFileSync(
  join(dir, "erc1271-offline-validation.json"),
  `${JSON.stringify(evidence, null, 2)}\n`,
);
console.log(JSON.stringify(evidence, null, 2));
if (!evidence.erc1271Pass) process.exit(2);
if (evidence.productionHybridRejectsThrowawaySig.acceptsThrowaway) {
  console.error("UNEXPECTED: production Hybrid accepted throwaway sig");
  process.exit(3);
}
