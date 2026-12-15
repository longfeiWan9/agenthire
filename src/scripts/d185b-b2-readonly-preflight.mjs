/**
 * D18.5-B B2 — read-only real-network preflight.
 * ONE unpaid probe per provider. No payment headers, signatures, auto-pay, or LLM.
 */
import { writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const STORE = join(
  process.env.HOME,
  "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-9163d2bf-28b9-4e56-ae39-e1c3d96fd585/files/media/day18/d185b",
);
const LOCAL = join(process.cwd(), "docs/day18/evidence/d185b");
mkdirSync(STORE, { recursive: true });
mkdirSync(LOCAL, { recursive: true });

const MAINNET_RPC =
  process.env.BASE_MAINNET_RPC_URL?.trim() || "https://mainnet.base.org";
const SEPOLIA_RPC =
  process.env.BASE_SEPOLIA_RPC_URL?.trim() || "https://sepolia.base.org";
const AGENT402_URL = "https://agent402.tools/api/json-validate";
const QUICKNODE_URL = "https://x402.quicknode.com/0g-galileo/";
const MAINNET_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const AGENT402_EXPECTED_RECIPIENT =
  "0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0";
const QUICKNODE_EXPECTED_RECIPIENT =
  "0xF46394adDdA95A3d5bCC1124605E3d15D204623C";

function save(name, obj) {
  const text = JSON.stringify(obj, null, 2);
  writeFileSync(join(STORE, name), text);
  writeFileSync(join(LOCAL, name), text);
}

async function rpc(url, method, params = []) {
  const started = new Date().toISOString();
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  return { started, httpStatus: res.status, json };
}

function redactHeaders(h) {
  const out = {};
  for (const [k, v] of Object.entries(h)) {
    if (/authorization|api-?key|cookie|payment/i.test(k)) {
      out[k] = "[redacted]";
    } else {
      out[k] = v;
    }
  }
  return out;
}

function pickExactOffer(accepts, networkWanted) {
  if (!Array.isArray(accepts)) return null;
  const matches = accepts.filter((a) => {
    const net = a.network || a.extra?.network || a.chainId;
    const amount = String(a.maxAmountRequired ?? a.amount ?? a.maxAmount ?? "");
    return (
      String(net).includes(networkWanted.replace("eip155:", "")) ||
      String(net) === networkWanted
    ) && amount === "1000";
  });
  return matches[0] || accepts.find((a) => String(a.maxAmountRequired ?? a.amount) === "1000") || accepts[0] || null;
}

async function unpaidAgent402() {
  const body = {
    data: { ok: true, probe: "d185b-unpaid" },
    schema: {
      type: "object",
      properties: { ok: { type: "boolean" } },
      required: ["ok"],
    },
  };
  const started = new Date().toISOString();
  const res = await fetch(AGENT402_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      // Explicitly NO payment / authorization headers
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { rawTextPreview: text.slice(0, 2000) };
  }
  return {
    started,
    finished: new Date().toISOString(),
    url: AGENT402_URL,
    method: "POST",
    httpStatus: res.status,
    responseHeaders: redactHeaders(Object.fromEntries(res.headers.entries())),
    body: json,
    paymentHeadersSent: false,
    autoPayClient: false,
  };
}

async function unpaidQuickNode() {
  const started = new Date().toISOString();
  const res = await fetch(QUICKNODE_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_blockNumber",
      params: [],
    }),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { rawTextPreview: text.slice(0, 2000) };
  }
  return {
    started,
    finished: new Date().toISOString(),
    url: QUICKNODE_URL,
    method: "POST",
    operation: "eth_blockNumber",
    httpStatus: res.status,
    responseHeaders: redactHeaders(Object.fromEntries(res.headers.entries())),
    body: json,
    paymentHeadersSent: false,
    autoPayClient: false,
  };
}

function erc20BalanceOfCalldata(address) {
  const addr = address.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  return `0x70a08231${addr}`;
}

async function tokenBalance(rpcUrl, token, holder) {
  const data = erc20BalanceOfCalldata(holder);
  const r = await rpc(rpcUrl, "eth_call", [
    { to: token, data },
    "latest",
  ]);
  const hex = r.json?.result;
  const atomic = hex && hex !== "0x" ? BigInt(hex).toString() : null;
  return { ...r, atomic };
}

async function ethBalance(rpcUrl, holder) {
  const r = await rpc(rpcUrl, "eth_getBalance", [holder, "latest"]);
  const hex = r.json?.result;
  const wei = hex && hex !== "0x" ? BigInt(hex).toString() : null;
  return { ...r, wei };
}

async function main() {
  const report = {
    mode: "READ_ONLY_PREFLIGHT",
    gates: {
      AGENTHIRE_MVP_PAID_X402: process.env.AGENTHIRE_MVP_PAID_X402 ?? null,
      AGENTHIRE_MVP_REAL_SESSION_OPS:
        process.env.AGENTHIRE_MVP_REAL_SESSION_OPS ?? null,
      OPENAI_API_KEY_len: (process.env.OPENAI_API_KEY || "").length,
    },
    rpc: {},
    unpaid: {},
    wallets: {},
    session: {},
    llm: {},
    counts: {
      unpaidProviderRequests: 0,
      readOnlyRpcRequests: 0,
      paidX402: 0,
      llmInference: 0,
    },
  };

  // B2-A RPC
  for (const [name, url, expect] of [
    ["baseMainnet", MAINNET_RPC, 8453],
    ["baseSepolia", SEPOLIA_RPC, 84532],
  ]) {
    const chain = await rpc(url, "eth_chainId");
    report.counts.readOnlyRpcRequests += 1;
    const block = await rpc(url, "eth_blockNumber");
    report.counts.readOnlyRpcRequests += 1;
    const chainId = chain.json?.result
      ? Number.parseInt(chain.json.result, 16)
      : null;
    report.rpc[name] = {
      urlLabel: url.includes("base.org") ? url : "(custom env RPC)",
      expectChainId: expect,
      observedChainId: chainId,
      chainOk: chainId === expect,
      blockHex: block.json?.result ?? null,
      blockNumber: block.json?.result
        ? Number.parseInt(block.json.result, 16)
        : null,
      timestamps: { chain: chain.started, block: block.started },
      usdc:
        expect === 8453
          ? MAINNET_USDC
          : SEPOLIA_USDC,
      explorer:
        expect === 8453
          ? "https://basescan.org"
          : "https://sepolia.basescan.org",
    };
  }

  // B2-C Agent402 unpaid — ONE request
  const a402 = await unpaidAgent402();
  report.counts.unpaidProviderRequests += 1;
  const a402Accepts =
    a402.body?.accepts ||
    a402.body?.paymentRequired?.accepts ||
    a402.body?.x402Version != null
      ? a402.body.accepts
      : a402.body?.accepts;
  // normalize common shapes
  let accepts =
    a402.body?.accepts ||
    a402.body?.paymentRequirements ||
    (a402.body?.x402Version != null ? a402.body.accepts : null);
  if (!accepts && a402.body?.accepts === undefined) {
    // v2 often nests under paymentRequired or top-level
    accepts = a402.body?.accepts ?? a402.body?.requirements?.accepts ?? null;
  }
  if (!accepts && typeof a402.body === "object" && a402.body) {
    accepts = a402.body.accepts ?? null;
  }
  const offer = pickExactOffer(accepts || [], "8453");
  const a402Recipient =
    offer?.payTo || offer?.recipient || offer?.extra?.payTo || null;
  report.unpaid.agent402 = {
    ...a402,
    parsed: {
      x402Version: a402.body?.x402Version ?? a402.body?.version ?? null,
      httpStatus: a402.httpStatus,
      offer,
      recipientFull: a402Recipient,
      asset: offer?.asset || null,
      amountAtomic: offer?.maxAmountRequired ?? offer?.amount ?? null,
      network: offer?.network || null,
      scheme: offer?.scheme || null,
      resource: offer?.resource || a402.body?.resource || null,
      timeout: offer?.maxTimeoutSeconds || offer?.timeout || null,
      matchesExpectedRecipient:
        a402Recipient &&
        a402Recipient.toLowerCase() ===
          AGENT402_EXPECTED_RECIPIENT.toLowerCase(),
      matchesHistoricalFee1000:
        String(offer?.maxAmountRequired ?? offer?.amount ?? "") === "1000",
      compatibleWithAdapterRecipient: AGENT402_EXPECTED_RECIPIENT,
    },
  };

  // B2-D QuickNode unpaid — ONE request
  const qn = await unpaidQuickNode();
  report.counts.unpaidProviderRequests += 1;
  let qAccepts =
    qn.body?.accepts ||
    qn.body?.paymentRequired?.accepts ||
    qn.body?.accepts;
  if (!qAccepts && qn.body) qAccepts = qn.body.accepts ?? null;
  const qOffer = pickExactOffer(qAccepts || [], "84532");
  const qRecipient =
    qOffer?.payTo || qOffer?.recipient || qOffer?.extra?.payTo || null;
  report.unpaid.quicknode = {
    ...qn,
    parsed: {
      x402Version: qn.body?.x402Version ?? qn.body?.version ?? null,
      httpStatus: qn.httpStatus,
      offer: qOffer,
      recipientFull: qRecipient,
      asset: qOffer?.asset || null,
      amountAtomic: qOffer?.maxAmountRequired ?? qOffer?.amount ?? null,
      network: qOffer?.network || null,
      scheme: qOffer?.scheme || null,
      resource: qOffer?.resource || qn.body?.resource || null,
      timeout: qOffer?.maxTimeoutSeconds || qOffer?.timeout || null,
      matchesExpectedRecipient:
        qRecipient &&
        qRecipient.toLowerCase() ===
          QUICKNODE_EXPECTED_RECIPIENT.toLowerCase(),
      matchesHistoricalFee1000:
        String(qOffer?.maxAmountRequired ?? qOffer?.amount ?? "") === "1000",
      compatibleWithIntegrationRecipient: QUICKNODE_EXPECTED_RECIPIENT,
    },
  };

  // B2-E wallets — historical Mainnet payer as "previously used, not PO-confirmed for D18.5"
  const historicalMainnetPayer =
    "0xd388aB098ed3E84c0D808776440B48F685198498";
  report.wallets.mainnetPayer = {
    status: "historical_not_po_confirmed_for_d185",
    address: historicalMainnetPayer,
    note: "Prior D14.1-C / D18 QA payer; PO must explicitly confirm for D18.5-C binding.",
  };
  try {
    const eth = await ethBalance(MAINNET_RPC, historicalMainnetPayer);
    report.counts.readOnlyRpcRequests += 1;
    const usdc = await tokenBalance(
      MAINNET_RPC,
      MAINNET_USDC,
      historicalMainnetPayer,
    );
    report.counts.readOnlyRpcRequests += 1;
    report.wallets.mainnetPayer.ethWei = eth.wei;
    report.wallets.mainnetPayer.usdcAtomic = usdc.atomic;
    report.wallets.mainnetPayer.usdcHuman =
      usdc.atomic != null ? (Number(usdc.atomic) / 1e6).toFixed(6) : null;
  } catch (e) {
    report.wallets.mainnetPayer.balanceError =
      e instanceof Error ? e.message : String(e);
  }

  report.wallets.sepoliaOwner = {
    status: "not_established",
    note: "No PO-confirmed Sepolia owner address for D18.5-D; do not invent.",
  };

  // B2-F session state — default product store if present (read-only)
  const productPathCandidates = [
    join(process.cwd(), ".agenthire-eip3009-state", "product", "eip3009-session-product.json"),
    join(
      process.env.HOME || "",
      ".agenthire",
      "eip3009",
      "product",
      "eip3009-session-product.json",
    ),
  ];
  let sessionFound = null;
  for (const p of productPathCandidates) {
    if (existsSync(p)) {
      try {
        sessionFound = { path: p, record: JSON.parse(readFileSync(p, "utf8")) };
        break;
      } catch {
        /* ignore */
      }
    }
  }
  report.session = {
    found: Boolean(sessionFound),
    path: sessionFound?.path ?? null,
    public: sessionFound
      ? {
          sessionId: sessionFound.record.sessionId ?? null,
          sessionAddress: sessionFound.record.sessionAddress ?? null,
          ownerWalletAddress: sessionFound.record.ownerWalletAddress ?? null,
          sessionMode: sessionFound.record.sessionMode ?? null,
          fundingStatus: sessionFound.record.fundingStatus ?? null,
          signerRuntimeStatus: sessionFound.record.signerRuntimeStatus ?? null,
          expiresAtUnix: sessionFound.record.expiresAtUnix ?? null,
          oneShotExecutionStatus:
            sessionFound.record.oneShotExecutionStatus ?? null,
          approvedFundingExposureAtomic:
            sessionFound.record.approvedFundingExposureAtomic ?? null,
        }
      : null,
    note: "No create/fund/re-arm/revoke performed.",
  };
  if (sessionFound?.record?.sessionAddress) {
    try {
      const bal = await tokenBalance(
        SEPOLIA_RPC,
        SEPOLIA_USDC,
        sessionFound.record.sessionAddress,
      );
      report.counts.readOnlyRpcRequests += 1;
      report.session.onChainUsdcAtomic = bal.atomic;
    } catch (e) {
      report.session.balanceError =
        e instanceof Error ? e.message : String(e);
    }
  }

  // B2-G LLM config presence only
  const envLocal = existsSync(".env.local")
    ? readFileSync(".env.local", "utf8")
    : "";
  report.llm = {
    openaiKeyPresentInEnvLocal: /OPENAI_API_KEY\s*=/.test(envLocal),
    openaiKeyLenAtProcessBoundary: (process.env.OPENAI_API_KEY || "").length,
    inferenceCalls: 0,
    status: "configuration-ready, not live-inference-verified",
    historicalProposedAllowance: {
      maxUpstreamRequests: 60,
      maxUserTurns: 40,
      maxConversations: 15,
      maxAppEstimatedUsd: 1.0,
      maxOutputTokensPerRequest: 1500,
      durationMinutes: 120,
      autoRetries: 0,
      fallbackModels: 0,
      note: "PROPOSED only — not activated",
    },
  };

  // Feasibility summary inputs
  report.feasibility = {
    liveCeilingAtomic: "1000",
    liveCeilingHuman: "0.001 USDC",
    historicalFeePerHire: "0.001 USDC",
    twoHiresCombined: "0.002 USDC",
    classificationHint:
      "ONE AUTONOMOUS HIRE ONLY per armed session under one-shot + 0.001 ceiling unless separate sessions/re-arm windows are used",
  };

  save("b2-readonly-preflight.json", report);
  console.log(
    JSON.stringify(
      {
        rpcOk: report.rpc.baseMainnet?.chainOk && report.rpc.baseSepolia?.chainOk,
        agent402Status: report.unpaid.agent402?.httpStatus,
        quicknodeStatus: report.unpaid.quicknode?.httpStatus,
        unpaidCount: report.counts.unpaidProviderRequests,
        rpcCount: report.counts.readOnlyRpcRequests,
        a402Amount: report.unpaid.agent402?.parsed?.amountAtomic,
        qnAmount: report.unpaid.quicknode?.parsed?.amountAtomic,
        a402PayTo: report.unpaid.agent402?.parsed?.recipientFull,
        qnPayTo: report.unpaid.quicknode?.parsed?.recipientFull,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
