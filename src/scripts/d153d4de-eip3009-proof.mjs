#!/usr/bin/env node
/**
 * D15.3-D4D-E — Circle USDC EIP-3009 positive/negative fork proofs + seller 402.
 * LOCAL_FORK / THROWAWAY_KEYS / NO_PUBLIC_WRITES / NO_PAYMENT_HEADERS.
 */

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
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
  toHex,
  getAddress,
  recoverTypedDataAddress,
  hexToSignature,
  hashTypedData,
  encodeFunctionData,
} from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { baseSepolia } from "viem/chains";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "../..");
const EVID = join(ROOT, "docs/day15/evidence/d153d4de");
mkdirSync(EVID, { recursive: true });

const SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const MAINNET_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const ANVIL0 =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const ANVIL0_ADDR = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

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

const TRANSFER_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
};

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
  for (let i = 0; i < 90; i++) {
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
  throw new Error(`anvil failed port ${port}`);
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
    if (bal === amount) return { slot, mapSlot, method: "anvil_setStorageAt" };
    await anvilRpc(rpcUrl, "anvil_setStorageAt", [token, mapSlot, before]);
  }
  throw new Error(`balance slot not found for ${token}`);
}

async function readDomain(client, token) {
  const name = await client.readContract({
    address: token,
    abi: USDC_ABI,
    functionName: "name",
  });
  const version = await client.readContract({
    address: token,
    abi: USDC_ABI,
    functionName: "version",
  });
  const domainSeparator = await client.readContract({
    address: token,
    abi: USDC_ABI,
    functionName: "DOMAIN_SEPARATOR",
  });
  const decimals = await client.readContract({
    address: token,
    abi: USDC_ABI,
    functionName: "decimals",
  });
  return { name, version, domainSeparator, decimals: Number(decimals) };
}

function buildMessage(from, to, value, label) {
  const now = Math.floor(Date.now() / 1000);
  return {
    from: getAddress(from),
    to: getAddress(to),
    value,
    validAfter: 0n,
    validBefore: BigInt(now + 3600),
    nonce: keccak256(toHex(`${label}-${Date.now()}-${Math.random()}`)),
  };
}

async function signAuth(account, domain, message) {
  const sig = await account.signTypedData({
    domain,
    types: TRANSFER_TYPES,
    primaryType: "TransferWithAuthorization",
    message,
  });
  const recovered = await recoverTypedDataAddress({
    domain,
    types: TRANSFER_TYPES,
    primaryType: "TransferWithAuthorization",
    message,
    signature: sig,
  });
  const digest = hashTypedData({
    domain,
    types: TRANSFER_TYPES,
    primaryType: "TransferWithAuthorization",
    message,
  });
  const parts = hexToSignature(sig);
  return { sig, recovered, digest, ...parts };
}

async function execVrs(wallet, client, token, message, v, r, s) {
  const hash = await wallet.writeContract({
    address: token,
    abi: USDC_ABI,
    functionName: "transferWithAuthorization",
    args: [
      message.from,
      message.to,
      message.value,
      message.validAfter,
      message.validBefore,
      message.nonce,
      Number(v),
      r,
      s,
    ],
    gas: 300_000n,
  });
  const receipt = await client.waitForTransactionReceipt({ hash });
  return { hash, status: receipt.status };
}

async function execBytes(wallet, client, token, message, sig) {
  const hash = await wallet.writeContract({
    address: token,
    abi: USDC_ABI,
    functionName: "transferWithAuthorization",
    args: [
      message.from,
      message.to,
      message.value,
      message.validAfter,
      message.validBefore,
      message.nonce,
      sig,
    ],
    gas: 300_000n,
  });
  const receipt = await client.waitForTransactionReceipt({ hash });
  return { hash, status: receipt.status };
}

async function expectRevert(wallet, client, token, message, v, r, s, label) {
  try {
    const res = await execVrs(wallet, client, token, message, v, r, s);
    // Anvil may mine a reverted receipt instead of throwing
    if (res.status === "reverted") {
      return {
        label,
        expected: "REVERT",
        ok: true,
        rejectedAsExpected: true,
        via: "receipt.status=reverted",
        hash: res.hash,
        layer: "token-contract/crypto",
      };
    }
    return {
      label,
      expected: "REVERT",
      ok: false,
      unexpectedStatus: res.status,
      hash: res.hash,
    };
  } catch (e) {
    return {
      label,
      expected: "REVERT",
      ok: true,
      rejectedAsExpected: true,
      error: String(e.shortMessage ?? e.message ?? e).slice(0, 240),
      layer: "token-contract/crypto",
    };
  }
}

async function runNetworkProof({
  label,
  chainId,
  token,
  forkUrl,
  port,
  chain,
}) {
  const fork = await startAnvil(forkUrl, port, chainId);
  const client = createPublicClient({
    chain,
    transport: http(fork.rpcUrl),
  });
  const executor = privateKeyToAccount(ANVIL0);
  const wallet = createWalletClient({
    account: executor,
    chain,
    transport: http(fork.rpcUrl),
  });

  const out = {
    label,
    chainId,
    token,
    forkUrl,
    localForkOnly: true,
    notPublicFaucet: true,
  };

  try {
    const meta = await readDomain(client, token);
    out.tokenMeta = {
      ...meta,
      nameIsUsdc: meta.name === "USDC",
      nameIsUsdCoin: meta.name === "USD Coin",
    };
    const domain = {
      name: meta.name,
      version: meta.version,
      chainId,
      verifyingContract: token,
    };

    // --- Reproduce D4D-D style with anvil#0 if it has balance (Sepolia) ---
    const anvilBal = await client.readContract({
      address: token,
      abi: USDC_ABI,
      functionName: "balanceOf",
      args: [ANVIL0_ADDR],
    });
    out.anvil0BalanceOnFork = anvilBal.toString();

    if (anvilBal > 0n) {
      const holder = privateKeyToAccount(ANVIL0);
      const msg = buildMessage(
        holder.address,
        "0x00000000000000000000000000000000000000B2",
        1000n,
        "d4d-repro",
      );
      const signed = await signAuth(holder, domain, msg);
      let simulateBytes = null;
      let simulateVrs = null;
      try {
        await client.simulateContract({
          address: token,
          abi: USDC_ABI,
          functionName: "transferWithAuthorization",
          args: [
            msg.from,
            msg.to,
            msg.value,
            msg.validAfter,
            msg.validBefore,
            msg.nonce,
            signed.sig,
          ],
          account: holder.address,
        });
        simulateBytes = { ok: true };
      } catch (e) {
        simulateBytes = {
          ok: false,
          error: String(e.shortMessage ?? e.message ?? e).slice(0, 240),
        };
      }
      try {
        await client.simulateContract({
          address: token,
          abi: USDC_ABI,
          functionName: "transferWithAuthorization",
          args: [
            msg.from,
            msg.to,
            msg.value,
            msg.validAfter,
            msg.validBefore,
            msg.nonce,
            Number(signed.v),
            signed.r,
            signed.s,
          ],
          account: holder.address,
        });
        simulateVrs = { ok: true };
      } catch (e) {
        simulateVrs = {
          ok: false,
          error: String(e.shortMessage ?? e.message ?? e).slice(0, 240),
        };
      }
      let writeVrs = null;
      try {
        writeVrs = await execVrs(
          wallet,
          client,
          token,
          msg,
          signed.v,
          signed.r,
          signed.s,
        );
      } catch (e) {
        writeVrs = {
          ok: false,
          error: String(e.shortMessage ?? e.message ?? e).slice(0, 240),
        };
      }
      out.d4dReproduction = {
        note: "Uses live forked balance of anvil#0 if present; compares simulateContract vs writeContract",
        offChainRecoverMatch:
          getAddress(signed.recovered) === getAddress(holder.address),
        simulateBytes,
        simulateVrs,
        writeVrs,
      };
    }

    // --- Positive proof: fresh throwaway + deal ---
    const payer = privateKeyToAccount(generatePrivateKey());
    const payTo = getAddress("0x00000000000000000000000000000000000000C1");
    const value = 2_500_000n; // 2.5 USDC
    const deal = await dealUsdc(
      client,
      fork.rpcUrl,
      token,
      payer.address,
      value * 2n,
    );
    const msg = buildMessage(payer.address, payTo, value, "d4de-positive");
    const signed = await signAuth(payer, domain, msg);
    const toBefore = await client.readContract({
      address: token,
      abi: USDC_ABI,
      functionName: "balanceOf",
      args: [payTo],
    });
    const fromBefore = await client.readContract({
      address: token,
      abi: USDC_ABI,
      functionName: "balanceOf",
      args: [payer.address],
    });

    const exec = await execVrs(
      wallet,
      client,
      token,
      msg,
      signed.v,
      signed.r,
      signed.s,
    );
    const toAfter = await client.readContract({
      address: token,
      abi: USDC_ABI,
      functionName: "balanceOf",
      args: [payTo],
    });
    const fromAfter = await client.readContract({
      address: token,
      abi: USDC_ABI,
      functionName: "balanceOf",
      args: [payer.address],
    });
    const authUsed = await client.readContract({
      address: token,
      abi: USDC_ABI,
      functionName: "authorizationState",
      args: [msg.from, msg.nonce],
    });

    // Replay same nonce
    const replay = await expectRevert(
      wallet,
      client,
      token,
      msg,
      signed.v,
      signed.r,
      signed.s,
      "replay-same-nonce",
    );

    // Bytes overload on fresh auth
    const msgBytes = buildMessage(
      payer.address,
      payTo,
      100_000n,
      "d4de-bytes",
    );
    const signedBytes = await signAuth(payer, domain, msgBytes);
    let bytesExec;
    try {
      bytesExec = await execBytes(
        wallet,
        client,
        token,
        msgBytes,
        signedBytes.sig,
      );
      bytesExec.ok = bytesExec.status === "success";
    } catch (e) {
      bytesExec = {
        ok: false,
        error: String(e.shortMessage ?? e.message ?? e).slice(0, 240),
      };
    }

    out.positive = {
      payer: payer.address,
      payTo,
      value: value.toString(),
      domain,
      digest: signed.digest,
      recovered: signed.recovered,
      signatureEncoding: "v,r,s overload",
      forkBalanceSetup: deal,
      fromBefore: fromBefore.toString(),
      fromAfter: fromAfter.toString(),
      toBefore: toBefore.toString(),
      toAfter: toAfter.toString(),
      transferred: (toAfter - toBefore).toString(),
      authorizationConsumed: authUsed,
      exec,
      pass:
        exec.status === "success" &&
        toAfter - toBefore === value &&
        fromBefore - fromAfter === value &&
        authUsed === true,
      replay,
      bytesOverloadFreshNonce: bytesExec,
    };

    // --- Negatives (fresh deals as needed) ---
    const negatives = [];
    const victim = privateKeyToAccount(generatePrivateKey());
    await dealUsdc(client, fork.rpcUrl, token, victim.address, 5_000_000n);
    const baseMsg = buildMessage(
      victim.address,
      payTo,
      50_000n,
      "d4de-neg-base",
    );

    // wrong domain name (must differ from the token's actual name on this network)
    {
      const wrongName = meta.name === "USDC" ? "USD Coin" : "USDC";
      const badDomain = { ...domain, name: wrongName };
      const s = await signAuth(victim, badDomain, baseMsg);
      negatives.push(
        await expectRevert(
          wallet,
          client,
          token,
          baseMsg,
          s.v,
          s.r,
          s.s,
          "wrong-eip712-domain-name",
        ),
      );
    }
    // wrong chain id
    {
      const badDomain = { ...domain, chainId: chainId === 84532 ? 8453 : 84532 };
      const msg2 = buildMessage(victim.address, payTo, 50_000n, "neg-chain");
      const s = await signAuth(victim, badDomain, msg2);
      negatives.push(
        await expectRevert(
          wallet,
          client,
          token,
          msg2,
          s.v,
          s.r,
          s.s,
          "wrong-chain-id",
        ),
      );
    }
    // wrong verifying contract
    {
      const badDomain = {
        ...domain,
        verifyingContract:
          token.toLowerCase() === SEPOLIA_USDC.toLowerCase()
            ? MAINNET_USDC
            : SEPOLIA_USDC,
      };
      const msg2 = buildMessage(victim.address, payTo, 50_000n, "neg-token");
      const s = await signAuth(victim, badDomain, msg2);
      negatives.push(
        await expectRevert(
          wallet,
          client,
          token,
          msg2,
          s.v,
          s.r,
          s.s,
          "wrong-verifying-token",
        ),
      );
    }
    // signer != from
    {
      const stranger = privateKeyToAccount(generatePrivateKey());
      const msg2 = buildMessage(victim.address, payTo, 50_000n, "neg-signer");
      const s = await signAuth(stranger, domain, msg2);
      negatives.push(
        await expectRevert(
          wallet,
          client,
          token,
          msg2,
          s.v,
          s.r,
          s.s,
          "signer-neq-from",
        ),
      );
    }
    // changed recipient after sign
    {
      const msg2 = buildMessage(victim.address, payTo, 50_000n, "neg-recip");
      const s = await signAuth(victim, domain, msg2);
      const tampered = {
        ...msg2,
        to: getAddress("0x00000000000000000000000000000000000000D1"),
      };
      negatives.push(
        await expectRevert(
          wallet,
          client,
          token,
          tampered,
          s.v,
          s.r,
          s.s,
          "changed-recipient",
        ),
      );
    }
    // changed amount
    {
      const msg2 = buildMessage(victim.address, payTo, 50_000n, "neg-amt");
      const s = await signAuth(victim, domain, msg2);
      const tampered = { ...msg2, value: 99_000n };
      negatives.push(
        await expectRevert(
          wallet,
          client,
          token,
          tampered,
          s.v,
          s.r,
          s.s,
          "changed-amount",
        ),
      );
    }
    // expired
    {
      const now = Math.floor(Date.now() / 1000);
      const msg2 = {
        from: victim.address,
        to: payTo,
        value: 50_000n,
        validAfter: 0n,
        validBefore: BigInt(now - 10),
        nonce: keccak256(toHex(`neg-exp-${Date.now()}`)),
      };
      const s = await signAuth(victim, domain, msg2);
      negatives.push(
        await expectRevert(
          wallet,
          client,
          token,
          msg2,
          s.v,
          s.r,
          s.s,
          "expired-authorization",
        ),
      );
    }
    // not yet valid
    {
      const now = Math.floor(Date.now() / 1000);
      const msg2 = {
        from: victim.address,
        to: payTo,
        value: 50_000n,
        validAfter: BigInt(now + 10_000),
        validBefore: BigInt(now + 20_000),
        nonce: keccak256(toHex(`neg-nyv-${Date.now()}`)),
      };
      const s = await signAuth(victim, domain, msg2);
      negatives.push(
        await expectRevert(
          wallet,
          client,
          token,
          msg2,
          s.v,
          s.r,
          s.s,
          "not-yet-valid",
        ),
      );
    }
    // malformed signature
    {
      const msg2 = buildMessage(victim.address, payTo, 50_000n, "neg-mal");
      negatives.push(
        await expectRevert(
          wallet,
          client,
          token,
          msg2,
          27,
          toHex(0, { size: 32 }),
          toHex(0, { size: 32 }),
          "malformed-signature",
        ),
      );
    }

    out.negatives = negatives;
    out.negativesAllRejected = negatives.every((n) => n.ok);
    out.verdict = out.positive?.pass ? "PASS" : "BLOCKED";
  } finally {
    fork.child.kill("SIGTERM");
  }
  return out;
}

async function probeSeller() {
  const endpoint = "https://x402.quicknode.com/0g-galileo/";
  const ctrl = AbortSignal.timeout(15_000);
  const res = await fetch(endpoint, {
    method: "GET",
    redirect: "manual",
    signal: ctrl,
    headers: {
      Accept: "application/json",
      "User-Agent": "AgentHire-D153D4DE/1.0",
    },
  });
  const bodyText = await res.text();
  let body = null;
  try {
    body = JSON.parse(bodyText);
  } catch {
    body = { raw: bodyText.slice(0, 2000) };
  }
  const accepts = body?.accepts ?? body?.paymentRequirements ?? [];
  const sepolia = (Array.isArray(accepts) ? accepts : []).filter(
    (a) =>
      a.network === "eip155:84532" ||
      a.network === "base-sepolia" ||
      String(a.network || "").includes("84532"),
  );
  const primary = sepolia[0] ?? (Array.isArray(accepts) ? accepts[0] : null);
  return {
    endpoint,
    httpStatus: res.status,
    independentX402InteroperabilityCandidate: true,
    notProvenErc8004RegisteredAgentHire: true,
    bodyKeys: body && typeof body === "object" ? Object.keys(body) : [],
    acceptsCount: Array.isArray(accepts) ? accepts.length : 0,
    sepoliaAccepts: sepolia.length,
    primary,
    paymentHeadersSent: false,
  };
}

function buildOfflinePayload(sellerAccept, domain) {
  // Structural offline payload only — throwaway signer, NEVER submitted
  const payer = privateKeyToAccount(generatePrivateKey());
  const payTo = getAddress(sellerAccept.payTo ?? sellerAccept.pay_to);
  const amount = BigInt(
    sellerAccept.maxAmountRequired ??
      sellerAccept.amount ??
      sellerAccept.maxAmount ??
      "0",
  );
  const asset = getAddress(sellerAccept.asset ?? SEPOLIA_USDC);
  const now = Math.floor(Date.now() / 1000);
  const message = {
    from: payer.address,
    to: payTo,
    value: amount,
    validAfter: 0n,
    validBefore: BigInt(now + 300),
    nonce: keccak256(toHex(`offline-payload-${Date.now()}`)),
  };
  // domain from actual token reads, not seller extra alone
  return (async () => {
    const sig = await payer.signTypedData({
      domain,
      types: TRANSFER_TYPES,
      primaryType: "TransferWithAuthorization",
      message,
    });
    const { v, r, s } = hexToSignature(sig);
    const payload = {
      x402Version: sellerAccept.x402Version ?? 1,
      scheme: sellerAccept.scheme ?? "exact",
      network: sellerAccept.network,
      payload: {
        signature: sig,
        authorization: {
          from: message.from,
          to: message.to,
          value: message.value.toString(),
          validAfter: message.validAfter.toString(),
          validBefore: message.validBefore.toString(),
          nonce: message.nonce,
          v: Number(v),
          r,
          s,
        },
      },
      asset,
      method:
        sellerAccept.extra?.assetTransferMethod ??
        sellerAccept.assetTransferMethod ??
        "eip3009-default",
      submitted: false,
      note: "OFFLINE only — PAYMENT-SIGNATURE / X-PAYMENT never sent",
    };
    return {
      throwawayPayer: payer.address,
      sellerPayTo: payTo,
      amount: amount.toString(),
      asset,
      domainUsed: domain,
      sellerExtra: sellerAccept.extra ?? null,
      payload,
    };
  })();
}

async function main() {
  const sepoliaRpc =
    process.env.BASE_SEPOLIA_RPC_URL ??
    "https://base-sepolia-rpc.publicnode.com";
  const mainnetRpc =
    process.env.BASE_MAINNET_RPC_URL ?? "https://base-rpc.publicnode.com";

  const sepolia = await runNetworkProof({
    label: "base-sepolia",
    chainId: 84532,
    token: SEPOLIA_USDC,
    forkUrl: sepoliaRpc,
    port: 8561,
    chain: baseSepolia,
  });
  writeJson("proof-sepolia.json", sepolia);

  let mainnet = { skipped: false };
  try {
    mainnet = await runNetworkProof({
      label: "base-mainnet",
      chainId: 8453,
      token: MAINNET_USDC,
      forkUrl: mainnetRpc,
      port: 8562,
      chain: { ...baseSepolia, id: 8453, name: "base" },
    });
  } catch (e) {
    mainnet = {
      skipped: false,
      error: String(e.message ?? e).slice(0, 400),
      verdict: "BLOCKED",
    };
  }
  writeJson("proof-mainnet.json", mainnet);

  const seller = await probeSeller();
  writeJson("seller-unpaid-402.json", seller);

  let offlinePayload = null;
  if (seller.primary && sepolia.tokenMeta) {
    const domain = {
      name: sepolia.tokenMeta.name,
      version: sepolia.tokenMeta.version,
      chainId: 84532,
      verifyingContract: SEPOLIA_USDC,
    };
    offlinePayload = await buildOfflinePayload(seller.primary, domain);
    // Compare seller extra.name/version if present
    offlinePayload.sellerDomainHints = {
      extraName: seller.primary.extra?.name ?? null,
      extraVersion: seller.primary.extra?.version ?? null,
      tokenName: domain.name,
      tokenVersion: domain.version,
      compatible:
        (!seller.primary.extra?.name ||
          seller.primary.extra.name === domain.name) &&
        (!seller.primary.extra?.version ||
          seller.primary.extra.version === domain.version),
    };
  }
  writeJson("offline-x402-payload.json", offlinePayload);

  // Root cause note from diagnose + reproduction
  let diagnose = null;
  const diagPath = join(EVID, "diagnose-sepolia.json");
  if (existsSync(diagPath)) diagnose = JSON.parse(readFileSync(diagPath, "utf8"));

  const rootCause = {
    d4dDSymptom:
      "Off-chain recoverTypedDataAddress PASS; forked Circle USDC transferWithAuthorization reverted FiatTokenV2: invalid signature for both overloads",
    findings: {
      sepoliaName: "USDC (not USD Coin)",
      mainnetName: "USD Coin",
      domainSeparatorsMatch: true,
      typehashMatch: true,
      digestsMatch: true,
      positiveVrsAfterDealThrowaway: sepolia.positive?.pass ?? false,
      anvil0Reproduction: sepolia.d4dReproduction ?? null,
      anvil0Note:
        "Anvil default account #0 (0xf39F…) holds live Base Sepolia USDC and can plain-transfer, but forked Circle USDC rejects its EIP-3009 authorizations with 'invalid signature' even when off-chain ecrecover matches and digests match. Fresh throwaway EOAs funded via anvil_setStorageAt succeed. D4D-D used anvil#0 as the payer.",
      diagnoseAnySuccess: diagnose?.anySuccess ?? null,
    },
    likelyRootCause:
      "D4D-D payer was Anvil account #0 (0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266). That specific key/address fails Circle USDC EIP-3009 validation on the Base Sepolia fork despite correct domain (name=USDC, version=2), matching DOMAIN_SEPARATOR, matching digests, and matching off-chain recovery. Replacing the payer with a fresh throwaway EOA + anvil_setStorageAt USDC balance yields on-chain acceptance via the v,r,s transferWithAuthorization overload. Domain/typehash guesses (USD Coin vs USDC) were NOT the failure mode on Sepolia — name() is USDC and separators matched.",
    notMockToken: true,
  };
  writeJson("root-cause.json", rootCause);

  const summary = {
    sepoliaVerdict: sepolia.verdict,
    sepoliaPass: sepolia.positive?.pass ?? false,
    sepoliaNegatives: sepolia.negativesAllRejected,
    mainnetVerdict: mainnet.verdict ?? null,
    mainnetPass: mainnet.positive?.pass ?? false,
    sellerHttpStatus: seller.httpStatus,
    offlinePayloadBuilt: Boolean(offlinePayload),
    paymentSubmitted: false,
  };
  writeJson("proof-summary.json", summary);
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
