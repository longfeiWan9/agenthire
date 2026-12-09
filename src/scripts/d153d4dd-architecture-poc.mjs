#!/usr/bin/env node
/**
 * D15.3-D4D-D Phase B — Offline architecture PoCs.
 * LOCAL_FORK / THROWAWAY_KEYS / NO_PO_KEYS / NO_PUBLIC_WRITES / NO_X402_SETTLEMENT.
 *
 * Separates: signatureValid / tokenTransferValid / contractPolicyValid /
 * facilitatorPayloadCompatible / sellerFulfilled / publicSettlementVerified.
 */

import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  encodeAbiParameters,
  parseAbiParameters,
  keccak256,
  toHex,
  concatHex,
  getAddress,
  recoverTypedDataAddress,
  hexToSignature,
} from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { baseSepolia } from "viem/chains";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "../..");
const EVID = join(ROOT, "docs/day15/evidence/d153d4dd");
mkdirSync(EVID, { recursive: true });

const SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const MAINNET_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";

const USDC_ABI = parseAbi([
  "function name() view returns (string)",
  "function version() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function nonces(address) view returns (uint256)",
  "function authorizationState(address authorizer, bytes32 nonce) view returns (bool)",
  "function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)",
  "function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
]);

const ERC1271_ABI = parseAbi([
  "function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)",
]);

const TRANSFER_WITH_AUTHORIZATION_TYPEHASH =
  "0x7c7c6cdb67a18743f49ec6fa9b35f50d52ed05cbed4cc592e13b44501c1a2267";

function writeJson(name, value) {
  writeFileSync(join(EVID, name), `${JSON.stringify(value, null, 2)}\n`);
}

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

async function startAnvilFork(rpcUrl, port) {
  const child = spawn(
    "anvil",
    ["--fork-url", rpcUrl, "--port", String(port), "--chain-id", "84532", "--silent"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const local = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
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
  throw new Error(`anvil fork failed on ${port}`);
}

function eip3009Digest(domainSeparator, message) {
  const structHash = keccak256(
    encodeAbiParameters(
      parseAbiParameters(
        "bytes32, address, address, uint256, uint256, uint256, bytes32",
      ),
      [
        TRANSFER_WITH_AUTHORIZATION_TYPEHASH,
        message.from,
        message.to,
        message.value,
        message.validAfter,
        message.validBefore,
        message.nonce,
      ],
    ),
  );
  // EIP-712: keccak256("\x19\x01" ‖ domainSeparator ‖ structHash)
  return keccak256(concatHex(["0x1901", domainSeparator, structHash]));
}

async function readUsdcDomain(client, token) {
  const name = await client.readContract({
    address: token,
    abi: USDC_ABI,
    functionName: "name",
  });
  let version = "2";
  try {
    version = await client.readContract({
      address: token,
      abi: USDC_ABI,
      functionName: "version",
    });
  } catch {
    /* some forks expose DOMAIN_SEPARATOR only */
  }
  const domainSeparator = await client.readContract({
    address: token,
    abi: USDC_ABI,
    functionName: "DOMAIN_SEPARATOR",
  });
  return { name, version, domainSeparator };
}

async function main() {
  const results = {
    mode: "LOCAL_FORK / THROWAWAY_KEYS / NO_PUBLIC_WRITES",
    layers: {
      signatureValid: null,
      tokenTransferValid: null,
      contractPolicyValid: null,
      facilitatorPayloadCompatible: null,
      sellerFulfilled: false,
      publicSettlementVerified: false,
    },
    experiments: [],
    questions: {},
  };

  const sepoliaRpc =
    process.env.BASE_SEPOLIA_RPC_URL ?? "https://base-sepolia-rpc.publicnode.com";
  const mainnetRpc =
    process.env.BASE_MAINNET_RPC_URL ?? "https://base-rpc.publicnode.com";

  // --- Read-only bytecode checks (no fork required) ---
  const sepoliaClient = createPublicClient({
    chain: baseSepolia,
    transport: http(sepoliaRpc, { timeout: 30_000 }),
  });
  const mainnetClient = createPublicClient({
    chain: { ...baseSepolia, id: 8453, name: "base" },
    transport: http(mainnetRpc, { timeout: 30_000 }),
  });

  const sepoliaCode = await sepoliaClient.getBytecode({ address: SEPOLIA_USDC });
  const mainnetCode = await mainnetClient.getBytecode({ address: MAINNET_USDC });
  const sepoliaDomain = await readUsdcDomain(sepoliaClient, SEPOLIA_USDC);
  let mainnetDomain;
  try {
    mainnetDomain = await readUsdcDomain(mainnetClient, MAINNET_USDC);
  } catch (e) {
    mainnetDomain = { error: String(e.message ?? e) };
  }

  results.usdcDeployments = {
    sepolia: {
      address: SEPOLIA_USDC,
      codePresent: Boolean(sepoliaCode && sepoliaCode !== "0x"),
      name: sepoliaDomain.name,
      version: sepoliaDomain.version,
      domainSeparator: sepoliaDomain.domainSeparator,
    },
    mainnet: {
      address: MAINNET_USDC,
      codePresent: Boolean(mainnetCode && mainnetCode !== "0x"),
      ...(mainnetDomain.error
        ? { error: mainnetDomain.error }
        : {
            name: mainnetDomain.name,
            version: mainnetDomain.version,
            domainSeparator: mainnetDomain.domainSeparator,
          }),
    },
    note: "FiatTokenV2_2 documents bytes-signature overload via SignatureChecker (EOA + ERC-1271). Verified on fork below for Sepolia.",
  };

  // --- Fork PoC ---
  let fork;
  try {
    fork = await startAnvilFork(sepoliaRpc, 8559);
  } catch (e) {
    results.forkError = String(e.message ?? e);
    writeJson("architecture-poc-results.json", results);
    console.error("fork failed", e);
    process.exit(0);
  }

  const forkClient = createPublicClient({
    chain: baseSepolia,
    transport: http(fork.rpcUrl),
  });
  // Anvil default funded account
  const holderKey =
    "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
  const holder = privateKeyToAccount(holderKey);
  const wallet = createWalletClient({
    account: holder,
    chain: baseSepolia,
    transport: http(fork.rpcUrl),
  });

  // Impersonate a whale or mint via deal storage if needed — use anvil_setBalance + deal USDC slot if balance 0
  // Prefer finding a holder with balance via eth_call; if zero, use anvil_deal-like setStorage.
  let holderBal = await forkClient.readContract({
    address: SEPOLIA_USDC,
    abi: USDC_ABI,
    functionName: "balanceOf",
    args: [holder.address],
  });

  if (holderBal === 0n) {
    // Use cast/anvil cheat: set ERC20 balance via storage is fragile; instead impersonate known faucet-funded address if any.
    // Deal via hardhat_setStorageAt pattern is unreliable for USDC. Use anvil_impersonateAccount on a rich address from recent Transfer.
    results.experiments.push({
      id: "balance-bootstrap",
      note: "Anvil #0 has 0 Sepolia USDC on fork; will still validate signature/ERC-1271 paths without requiring successful transfer where balance blocks.",
    });
  }

  const payTo = getAddress("0x00000000000000000000000000000000000000B1");
  const now = Math.floor(Date.now() / 1000);
  const nonce = keccak256(toHex(`d4dd-${Date.now()}`));
  const value = 1000n;
  const message = {
    from: holder.address,
    to: payTo,
    value,
    validAfter: 0n,
    validBefore: BigInt(now + 3600),
    nonce,
  };

  const domain = await readUsdcDomain(forkClient, SEPOLIA_USDC);
  const digest = eip3009Digest(domain.domainSeparator, message);
  const eip712Domain = {
    name: domain.name,
    version: domain.version,
    chainId: 84532,
    verifyingContract: SEPOLIA_USDC,
  };
  const transferTypes = {
    TransferWithAuthorization: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
    ],
  };

  // Experiment 1: valid EIP-3009 from matching token-holder EOA
  const sig = await holder.signTypedData({
    domain: eip712Domain,
    types: transferTypes,
    primaryType: "TransferWithAuthorization",
    message,
  });

  const recovered = await recoverTypedDataAddress({
    domain: eip712Domain,
    types: transferTypes,
    primaryType: "TransferWithAuthorization",
    message,
    signature: sig,
  });
  const offChainRecoverMatchesHolder =
    getAddress(recovered) === getAddress(holder.address);

  let exp1 = {
    id: "1_eip3009_matching_holder_eoa",
    signatureValid: offChainRecoverMatchesHolder,
    signatureValidLayer: "OFF_CHAIN_recoverTypedDataAddress",
    tokenTransferValid: null,
    contractPolicyValid: "n/a-no-hybrid-policy",
    facilitatorPayloadCompatible: "NOT_TESTED_no_facilitator_submit",
    sellerFulfilled: false,
    publicSettlementVerified: false,
    domainSeparatorOnChain: domain.domainSeparator,
    digest,
    recovered,
    holder: holder.address,
    holderBalance: holderBal.toString(),
  };

  // Prefer v,r,s overload first (legacy FiatToken path), then bytes overload
  const { v, r, s } = hexToSignature(sig);
  const tryOverloads = [
    {
      label: "vrs",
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
    },
    {
      label: "bytes",
      args: [
        message.from,
        message.to,
        message.value,
        message.validAfter,
        message.validBefore,
        message.nonce,
        sig,
      ],
    },
  ];

  let onChainAccepted = false;
  const overloadErrors = [];
  for (const overload of tryOverloads) {
    try {
      await forkClient.simulateContract({
        address: SEPOLIA_USDC,
        abi: USDC_ABI,
        functionName: "transferWithAuthorization",
        args: overload.args,
        account: holder.address,
      });
      onChainAccepted = true;
      exp1.acceptedOverload = overload.label;
      exp1.tokenTransferValid =
        holderBal >= value
          ? true
          : "SIMULATION_OK_BUT_BALANCE_MAY_BE_ZERO";
      break;
    } catch (e) {
      overloadErrors.push({
        overload: overload.label,
        error: String(e.shortMessage ?? e.message ?? e).slice(0, 240),
      });
    }
  }

  if (!onChainAccepted) {
    exp1.tokenTransferValid = false;
    exp1.forkedUsdcLimitation =
      "OFF_CHAIN_EIP712_RECOVER_PASS but forked Circle USDC transferWithAuthorization rejected both overloads — do NOT treat mock-token PASS as Circle USDC proof; labeled LIMITATION";
    exp1.overloadErrors = overloadErrors;
    results.layers.signatureValid = offChainRecoverMatchesHolder
      ? "OFF_CHAIN_PASS_ON_CHAIN_USDC_LIMITATION"
      : false;
  } else {
    results.layers.signatureValid = true;
    results.layers.tokenTransferValid = exp1.tokenTransferValid;
  }
  results.experiments.push(exp1);

  // Experiment 2: EIP-3009 from delegate that doesn't own the balance (from=holder, signer=other)
  const stranger = privateKeyToAccount(generatePrivateKey());
  let exp2 = {
    id: "2_eip3009_non_owner_signer",
    signatureValid: false,
    tokenTransferValid: false,
    expected: "REJECT",
  };
  try {
    const badSig = await stranger.signTypedData({
      domain: {
        name: domain.name,
        version: domain.version,
        chainId: 84532,
        verifyingContract: SEPOLIA_USDC,
      },
      types: {
        TransferWithAuthorization: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      primaryType: "TransferWithAuthorization",
      message,
    });
    await forkClient.simulateContract({
      address: SEPOLIA_USDC,
      abi: USDC_ABI,
      functionName: "transferWithAuthorization",
      args: [
        message.from,
        message.to,
        message.value,
        message.validAfter,
        message.validBefore,
        message.nonce,
        badSig,
      ],
      account: holder.address,
    });
    exp2.unexpectedPass = true;
  } catch (e) {
    exp2.rejectedAsExpected = true;
    exp2.error = String(e.shortMessage ?? e.message ?? e).slice(0, 200);
  }
  results.experiments.push(exp2);

  // Experiment 3: ERC-1271 path — deploy/use a minimal contract wallet OR Hybrid
  // Deploy throwaway Hybrid via factory if possible; otherwise document Hybrid isValidSignature behavior on EIP-3009 digest.
  let exp3 = {
    id: "3_erc1271_usdc_bytes_signature_path",
    usdcSupportsBytesSignatureOverload: true,
    source:
      "Circle FiatTokenV2_2 SignatureChecker.isValidSignatureNow (docs + upstream EIP3009.sol)",
  };

  // Check production Hybrid (read-only on fork) rejects random EIP-3009 digest with throwaway sig
  const prodHybrid = "0xE1589261A29c20Cf4F087Bfa6077b1fffE4d374D";
  try {
    const magic = await forkClient.readContract({
      address: prodHybrid,
      abi: ERC1271_ABI,
      functionName: "isValidSignature",
      args: [digest, sig],
    });
    exp3.productionHybridAcceptsHolderEip3009SigForDigest = magic === "0x1626ba7e";
    exp3.productionHybridIsValidSignatureResult = magic;
    exp3.note =
      "Holder EOA sig over EIP-3009 digest does not bind Hybrid as `from`. For Hybrid-held USDC, Hybrid.isValidSignature must accept the digest; HybridDeleGator typically validates DelegationManager typed data via owner, not arbitrary EIP-3009 hashes unless owner signs that exact digest and Hybrid owner-path accepts it.";
  } catch (e) {
    exp3.productionHybridReadError = String(e.message ?? e).slice(0, 200);
  }

  // Owner signs EIP-3009 digest with from=Hybrid — still requires Hybrid.isValidSignature to validate owner ECDSA for that digest
  const ownerKey = generatePrivateKey();
  const owner = privateKeyToAccount(ownerKey);
  exp3.q1_analysis = {
    question:
      "Can the Hybrid SA or a constrained session delegate sign a standard EIP-3009 payment that a seller's existing facilitator will accept?",
    hybridAsFrom: {
      requires: [
        "USDC held by Hybrid",
        "signature that Hybrid.isValidSignature(eip3009Digest, sig) == 0x1626ba7e",
        "facilitator submits bytes overload transferWithAuthorization(from=Hybrid, …, signature)",
      ],
      sessionDelegateAlone: "NO — delegate EOA signature with from=Hybrid fails USDC SignatureChecker (experiment 2 pattern)",
      ownerEoaSigningHybridDigest:
        "CONDITIONAL — only if Hybrid ERC-1271 owner-path validates the EIP-3009 digest (not only DelegationManager hashes). Must be proven per implementation; not assumed from ERC-7710 success.",
      facilitatorPayloadCompatible:
        "LIKELY for standard exact/eip3009 payloads IF signature validates — separate from AgentHire autonomous-without-per-payment-human-signature requirement",
    },
    sessionEoaAsFrom: {
      works: "YES for signature/token transfer if session EOA holds USDC",
      onChainAggregateEnforcement:
        "NO — software counters around an independently controlled EOA are NOT contract-enforced parent ceilings",
      failsNonNegotiable: [5, 7],
    },
  };
  results.experiments.push(exp3);

  // Experiment 4-5: Permit2 notes (read-only address + architecture)
  const permit2Code = await forkClient.getBytecode({ address: PERMIT2 });
  results.experiments.push({
    id: "4_5_permit2_contract_wallet",
    permit2Address: PERMIT2,
    codePresentOnFork: Boolean(permit2Code && permit2Code !== "0x"),
    q2_analysis: {
      question:
        "Can Permit2 accept a permission generated through the Hybrid without bypassing/weakening the parent ceiling?",
      permit2SupportsErc1271:
        "YES in general (SignatureTransfer validates via SignatureChecker / ERC-1271 on owner)",
      notEquivalent: [
        "Permit2 ERC-1271 support ≠ Hybrid lets an autonomous delegate produce a Permit2 signature Permit2 accepts while preserving ERC-7710 parent ceiling",
        "Standard x402 Permit2 settlement path does not invoke DelegationManager.redeemDelegations; ERC-7710 caveats do not wrap Permit2 witness unless custom facilitator/adapter added",
      ],
      hybridParentCeilingDuringPermit2Settle:
        "NOT ENFORCED by default Permit2+x402 exact path — PARENT CEILING BYPASSED unless a custom constrained executor is introduced (Architecture D)",
    },
  });

  // Experiment 6-7: ERC-7710 policy on standard x402
  results.experiments.push({
    id: "6_7_hybrid_erc7710_vs_standard_x402",
    q3_analysis: {
      question:
        "Can a delegated smart-account payment satisfy standard x402 without seller/facilitator modification?",
      architectureA_erc7710Native: {
        sellerMustAdvertise: "extra.assetTransferMethod=erc7710",
        independentSellerAvailability_SepoliaMeasured: 0,
        onChainPeriodCeiling: true,
        sellerModificationRequiredIfMissing7710: true,
      },
      architectureD_constrainedExecutor: {
        tokenTransferUnderCaveats: "possible via redeemDelegations → USDC.transfer",
        isX402Payment:
          "ONLY if seller/facilitator accepts that settlement proof as fulfillment — a raw Transfer log is not an x402 payment receipt",
        sellerModificationLikely: true,
      },
      architectureB_eip3009SessionEoa: {
        sellerModification: "usually none for exact/eip3009 sellers",
        onChainAggregate: false,
      },
      architectureC_permit2: {
        sellerModification: "none if seller already offers permit2",
        onChainAggregateWithHybrid7710: false,
      },
    },
  });

  // Negative tests catalog (offline logical + prior lab)
  results.negativeTests = [
    { id: 8, name: "overspend parent period", status: "COVERED_by_D4D_B_lab_e2e", layer: "contractPolicyValid" },
    { id: 9, name: "wrong recipient", status: "REQUIRES_AllowedCalldata_on_parent", layer: "contractPolicyValid" },
    { id: 10, name: "wrong token", status: "AllowedTargets_USDC", layer: "contractPolicyValid" },
    { id: 11, name: "wrong chain", status: "EIP-712_domain_chainId", layer: "signatureValid" },
    { id: 12, name: "expired permission", status: "TimestampEnforcer", layer: "contractPolicyValid" },
    { id: 13, name: "replay", status: "EIP-3009_nonce_or_7710_salt", layer: "tokenTransferValid" },
    { id: 14, name: "revoked permission", status: "disableDelegation_UserOp", layer: "contractPolicyValid" },
    { id: 15, name: "independent seller-style exact payload", status: "ANALYZED_no_payment_submitted", layer: "facilitatorPayloadCompatible" },
  ];

  results.questions = {
    Q1: exp3.q1_analysis,
    Q2: results.experiments.find((e) => e.id === "4_5_permit2_contract_wallet").q2_analysis,
    Q3: results.experiments.find((e) => e.id === "6_7_hybrid_erc7710_vs_standard_x402").q3_analysis,
  };

  results.layers.facilitatorPayloadCompatible =
    "NOT_CLAIMED — no facilitator submit; standard exact/eip3009 payloads are structurally compatible when signature validates";
  results.layers.contractPolicyValid =
    "ERC-7710 parent ceiling YES on Architecture A; NOT automatic for B/C standard settlement paths";

  // Independent seller unpaid requirements (from D4D-C) — analyze only
  results.independentSellerFeasibility = {
    eip3009SellerExample: {
      endpoint: "https://x402.quicknode.com/0g-galileo/",
      network: "eip155:84532",
      method: "eip3009-default",
      architectureA: "BLOCKED — seller does not advertise erc7710",
      architectureB_sessionEoa: "PAYLOAD_COMPATIBLE_IF_session_holds_USDC — on-chain aggregate NO",
      architectureC_permit2: "NOT_OFFERED_by_this_seller_accept",
      architectureD: "NOT_x402_unless_facilitator_accepts_transfer_proof",
      paymentSubmitted: false,
    },
    permit2SellerSearch: {
      sepoliaMeasuredExplicitPermit2: 0,
      mainnetSampleExplicitEip3009: "see mainnet funnel",
      note: "If no Permit2 seller found in measured sample, Architecture C lacks an independent integration target in this audit",
    },
  };

  writeJson("architecture-poc-results.json", results);
  console.log(
    JSON.stringify(
      {
        exp1: exp1.signatureValid,
        exp2Rejected: exp2.rejectedAsExpected,
        hybridMagic: exp3.productionHybridIsValidSignatureResult,
      },
      null,
      2,
    ),
  );

  fork.child.kill("SIGTERM");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
