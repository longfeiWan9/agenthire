#!/usr/bin/env node
/**
 * D15.3-D4D-E — Diagnose Circle USDC EIP-3009 failure from D4D-D.
 * LOCAL_FORK only. Throwaway keys. No public writes.
 */

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  keccak256,
  encodeAbiParameters,
  parseAbiParameters,
  concatHex,
  toHex,
  getAddress,
  recoverTypedDataAddress,
  hexToSignature,
  encodeFunctionData,
  hashTypedData,
} from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { baseSepolia } from "viem/chains";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "../..");
const EVID = join(ROOT, "docs/day15/evidence/d153d4de");
mkdirSync(EVID, { recursive: true });

const SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const ANVIL_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

const USDC_ABI = parseAbi([
  "function name() view returns (string)",
  "function version() view returns (string)",
  "function decimals() view returns (uint8)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
  "function balanceOf(address) view returns (uint256)",
  "function authorizationState(address authorizer, bytes32 nonce) view returns (bool)",
  "function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)",
  "function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)",
]);

const TYPEHASH = keccak256(
  toHex(
    "TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)",
  ),
);
const EIP712_DOMAIN_TYPEHASH = keccak256(
  toHex(
    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)",
  ),
);

function writeJson(name, value) {
  writeFileSync(join(EVID, name), `${JSON.stringify(value, null, 2)}\n`);
}

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

async function startAnvil(forkUrl, port, chainId) {
  const child = spawn(
    "anvil",
    [
      "--fork-url",
      forkUrl,
      "--port",
      String(port),
      "--chain-id",
      String(chainId),
      "--silent",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const local = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(local, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_chainId",
          params: [],
        }),
      });
      if (res.ok) return { child, rpcUrl: local };
    } catch {
      /* retry */
    }
    await sleep(200);
  }
  child.kill("SIGTERM");
  throw new Error(`anvil failed on ${port}`);
}

async function anvilRpc(rpcUrl, method, params) {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const j = await res.json();
  if (j.error) throw new Error(JSON.stringify(j.error));
  return j.result;
}

async function dealUsdc(client, rpcUrl, token, to, amount) {
  for (let slot = 0; slot <= 30; slot++) {
    const mapSlot = keccak256(
      encodeAbiParameters(parseAbiParameters("address, uint256"), [
        to,
        BigInt(slot),
      ]),
    );
    const before = await client.getStorageAt({ address: token, slot: mapSlot });
    await anvilRpc(rpcUrl, "anvil_setStorageAt", [
      token,
      mapSlot,
      toHex(amount, { size: 32 }),
    ]);
    const bal = await client.readContract({
      address: token,
      abi: USDC_ABI,
      functionName: "balanceOf",
      args: [to],
    });
    if (bal === amount) return { slot, mapSlot };
    await anvilRpc(rpcUrl, "anvil_setStorageAt", [token, mapSlot, before]);
  }
  throw new Error("USDC balance mapping slot not found");
}

async function main() {
  const report = {
    mission: "D15.3-D4D-E diagnose",
    typehashComputed: TYPEHASH,
    typehashExpectedConstant:
      "0x7c7c6cdb67a18743f49ec6fa9b35f50d52ed05cbed4cc592e13b44501c1a2267",
    typehashMatch:
      TYPEHASH ===
      "0x7c7c6cdb67a18743f49ec6fa9b35f50d52ed05cbed4cc592e13b44501c1a2267",
  };

  const sepoliaRpc =
    process.env.BASE_SEPOLIA_RPC_URL ??
    "https://base-sepolia-rpc.publicnode.com";
  const fork = await startAnvil(sepoliaRpc, 8560, 84532);
  const client = createPublicClient({
    chain: baseSepolia,
    transport: http(fork.rpcUrl),
  });
  const executor = privateKeyToAccount(ANVIL_KEY);
  const wallet = createWalletClient({
    account: executor,
    chain: baseSepolia,
    transport: http(fork.rpcUrl),
  });

  try {
    const name = await client.readContract({
      address: SEPOLIA_USDC,
      abi: USDC_ABI,
      functionName: "name",
    });
    const version = await client.readContract({
      address: SEPOLIA_USDC,
      abi: USDC_ABI,
      functionName: "version",
    });
    const domainSep = await client.readContract({
      address: SEPOLIA_USDC,
      abi: USDC_ABI,
      functionName: "DOMAIN_SEPARATOR",
    });
    const decimals = await client.readContract({
      address: SEPOLIA_USDC,
      abi: USDC_ABI,
      functionName: "decimals",
    });
    const chainIdHex = await anvilRpc(fork.rpcUrl, "eth_chainId", []);
    const chainId = Number(chainIdHex);

    const computedDomain = keccak256(
      encodeAbiParameters(
        parseAbiParameters("bytes32, bytes32, bytes32, uint256, address"),
        [
          EIP712_DOMAIN_TYPEHASH,
          keccak256(toHex(name)),
          keccak256(toHex(version)),
          BigInt(chainId),
          SEPOLIA_USDC,
        ],
      ),
    );

    // EIP-1967 impl
    const implSlot = await client.getStorageAt({
      address: SEPOLIA_USDC,
      slot: "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc",
    });

    report.network = {
      label: "Base Sepolia fork",
      forkRpc: sepoliaRpc,
      anvilChainId: chainId,
      usdc: SEPOLIA_USDC,
      name,
      version,
      decimals: Number(decimals),
      domainSeparatorOnChain: domainSep,
      domainSeparatorComputed: computedDomain,
      domainSeparatorsMatch: domainSep === computedDomain,
      eip1967ImplementationSlot: implSlot,
      noteNameIsUsdcNotUsdCoin: name === "USDC",
    };

    const payer = privateKeyToAccount(generatePrivateKey());
    const payTo = getAddress("0x00000000000000000000000000000000000000B1");
    const value = 1_000_000n;
    const nonce = keccak256(toHex(`d4de-diag-${Date.now()}`));
    const now = Math.floor(Date.now() / 1000);
    const message = {
      from: payer.address,
      to: payTo,
      value,
      validAfter: 0n,
      validBefore: BigInt(now + 3600),
      nonce,
    };

    const domain = {
      name,
      version,
      chainId: 84532,
      verifyingContract: SEPOLIA_USDC,
    };
    const types = {
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    };

    const typedDigest = hashTypedData({
      domain,
      types,
      primaryType: "TransferWithAuthorization",
      message,
    });
    const structHash = keccak256(
      encodeAbiParameters(
        parseAbiParameters(
          "bytes32, address, address, uint256, uint256, uint256, bytes32",
        ),
        [
          TYPEHASH,
          message.from,
          message.to,
          message.value,
          message.validAfter,
          message.validBefore,
          message.nonce,
        ],
      ),
    );
    const manualDigest = keccak256(
      concatHex(["0x1901", domainSep, structHash]),
    );

    const sig = await payer.signTypedData({
      domain,
      types,
      primaryType: "TransferWithAuthorization",
      message,
    });
    const recovered = await recoverTypedDataAddress({
      domain,
      types,
      primaryType: "TransferWithAuthorization",
      message,
      signature: sig,
    });
    const { v, r, s } = hexToSignature(sig);

    const deal = await dealUsdc(
      client,
      fork.rpcUrl,
      SEPOLIA_USDC,
      payer.address,
      value,
    );
    const balBefore = await client.readContract({
      address: SEPOLIA_USDC,
      abi: USDC_ABI,
      functionName: "balanceOf",
      args: [payer.address],
    });
    const toBefore = await client.readContract({
      address: SEPOLIA_USDC,
      abi: USDC_ABI,
      functionName: "balanceOf",
      args: [payTo],
    });

    report.message = {
      from: message.from,
      to: message.to,
      value: value.toString(),
      validAfter: "0",
      validBefore: message.validBefore.toString(),
      nonce,
    };
    report.digests = {
      viemHashTypedData: typedDigest,
      manualDomainSepStruct: manualDigest,
      digestsMatch: typedDigest === manualDigest,
    };
    report.signature = {
      encoding: "65-byte compact",
      sig,
      v: v.toString(),
      r,
      s,
      recovered,
      recoveredMatchesFrom:
        getAddress(recovered) === getAddress(message.from),
    };
    report.forkBalanceSetup = {
      method: "anvil_setStorageAt on balance mapping slot",
      slot: deal.slot,
      mapSlot: deal.mapSlot,
      balBefore: balBefore.toString(),
      notPublicFaucet: true,
    };

    const attempts = [];
    async function attempt(label, args) {
      const entry = { label, ok: false };
      try {
        const data = encodeFunctionData({
          abi: USDC_ABI,
          functionName: "transferWithAuthorization",
          args,
        });
        entry.calldata = data;
        const hash = await wallet.writeContract({
          address: SEPOLIA_USDC,
          abi: USDC_ABI,
          functionName: "transferWithAuthorization",
          args,
          gas: 300_000n,
        });
        const receipt = await client.waitForTransactionReceipt({ hash });
        entry.ok = receipt.status === "success";
        entry.txHash = hash;
        entry.status = receipt.status;
      } catch (e) {
        entry.ok = false;
        entry.error = String(e.shortMessage ?? e.message ?? e).slice(0, 400);
        try {
          const data = encodeFunctionData({
            abi: USDC_ABI,
            functionName: "transferWithAuthorization",
            args,
          });
          await anvilRpc(fork.rpcUrl, "eth_call", [
            { to: SEPOLIA_USDC, data, from: executor.address },
            "latest",
          ]);
        } catch (e2) {
          entry.revertData = String(e2).slice(0, 500);
        }
      }
      attempts.push(entry);
      return entry.ok;
    }

    const vNum = Number(v);
    const vAlt = vNum >= 27 ? vNum : vNum + 27;

    await attempt("vrs-v-as-returned", [
      message.from,
      message.to,
      message.value,
      message.validAfter,
      message.validBefore,
      message.nonce,
      vNum,
      r,
      s,
    ]);
    await attempt("vrs-v-normalized-27-28", [
      message.from,
      message.to,
      message.value,
      message.validAfter,
      message.validBefore,
      message.nonce,
      vAlt,
      r,
      s,
    ]);
    await attempt("bytes-signature", [
      message.from,
      message.to,
      message.value,
      message.validAfter,
      message.validBefore,
      message.nonce,
      sig,
    ]);

    // Raw digest ECDSA (should match EIP-712 if digest correct)
    const rawSig = await payer.sign({ hash: manualDigest });
    const rs = hexToSignature(rawSig);
    await attempt("vrs-sign-raw-manualDigest", [
      message.from,
      message.to,
      message.value,
      message.validAfter,
      message.validBefore,
      message.nonce,
      Number(rs.v) >= 27 ? Number(rs.v) : Number(rs.v) + 27,
      rs.r,
      rs.s,
    ]);

    report.attempts = attempts;
    report.anySuccess = attempts.some((a) => a.ok);

    if (report.anySuccess) {
      const balAfter = await client.readContract({
        address: SEPOLIA_USDC,
        abi: USDC_ABI,
        functionName: "balanceOf",
        args: [payer.address],
      });
      const toAfter = await client.readContract({
        address: SEPOLIA_USDC,
        abi: USDC_ABI,
        functionName: "balanceOf",
        args: [payTo],
      });
      const used = await client.readContract({
        address: SEPOLIA_USDC,
        abi: USDC_ABI,
        functionName: "authorizationState",
        args: [message.from, message.nonce],
      });
      report.postState = {
        payerBal: balAfter.toString(),
        payToBal: toAfter.toString(),
        payToDelta: (toAfter - toBefore).toString(),
        authorizationConsumed: used,
      };
    }

    // Hypothesis notes
    report.hypotheses = {
      domainMismatch: !report.network.domainSeparatorsMatch,
      digestMismatch: !report.digests.digestsMatch,
      recoverFailed: !report.signature.recoveredMatchesFrom,
      observed:
        "If digests match + recover matches + all overloads fail, investigate FiatToken blacklist packing in balance slot / SignatureChecker path / proxy.",
    };

    writeJson("diagnose-sepolia.json", report);
    console.log(
      JSON.stringify(
        {
          domainMatch: report.network.domainSeparatorsMatch,
          digestMatch: report.digests.digestsMatch,
          recoverMatch: report.signature.recoveredMatchesFrom,
          anySuccess: report.anySuccess,
          attempts: attempts.map((a) => ({
            label: a.label,
            ok: a.ok,
            error: a.error ?? null,
          })),
          name,
          version,
        },
        null,
        2,
      ),
    );
  } finally {
    fork.child.kill("SIGTERM");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
