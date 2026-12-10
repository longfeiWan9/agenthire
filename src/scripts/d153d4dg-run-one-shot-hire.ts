#!/usr/bin/env node
/**
 * D15.3-D4D-G — Single-attempt hire runner.
 *
 * Live paid requires:
 *   --live
 *   AGENTHIRE_CONFIRM_LIVE_PAID_X402=YES
 *   AGENTHIRE_EIP3009_SIGNER_TOKEN_FILE (0600; never printed)
 *   AGENTHIRE_SIGNER_HTTP_BASE_URL=http://127.0.0.1:17845
 *
 * Never retries. Never logs token/key/PAYMENT-SIGNATURE.
 */

import { readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  createPublicClient,
  decodeEventLog,
  getAddress,
  http,
  parseAbiItem,
  type Hex,
} from "viem";
import { baseSepolia } from "viem/chains";
import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
  G1_SERVICE_ENDPOINT,
} from "../payment/autonomous/eip3009-demo-session-constants.ts";
import { createSignerHttpClient } from "../payment/autonomous/eip3009-signer-http-client.ts";
import {
  runAutonomousEip3009Hire,
  selectAuthorizedExactOffer,
} from "../payment/autonomous/eip3009-autonomous-hire-runner.ts";
import {
  defaultEip3009RuntimeStateDir,
  runtimeLedgerDir,
} from "../payment/autonomous/eip3009-session-runtime-state.ts";
import {
  readEip3009SessionProduct,
  writeEip3009SessionProduct,
} from "../payment/autonomous/eip3009-session-product-store.ts";
import { readDurableLedger } from "../payment/autonomous/eip3009-session-durable-ledger.ts";
import type { PaymentRequiredEnvelope } from "../payment/x402-buyer/types.ts";

const RPC = process.env.BASE_SEPOLIA_RPC_URL?.trim() || "https://sepolia.base.org";
const OUT = "docs/day15/evidence/d153d4dg2b";
const TRANSFER = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);

function fail(code: number, payload: unknown): never {
  console.error(JSON.stringify(payload));
  process.exit(code);
}

function readTokenFile(path: string): string {
  const st = statSync(path);
  if ((st.mode & 0o077) !== 0) {
    fail(2, { ok: false, reason: "token_file_permissions_too_open" });
  }
  return readFileSync(path, "utf8").trim();
}

function cstNow(): string {
  return (
    new Date()
      .toLocaleString("sv-SE", { timeZone: "Asia/Shanghai" })
      .replace(" ", "T") + "+08:00"
  );
}

async function usdcBalance(
  client: ReturnType<typeof createPublicClient>,
  who: `0x${string}`,
): Promise<bigint> {
  return client.readContract({
    address: G1_BASE_SEPOLIA_USDC,
    abi: [
      {
        type: "function",
        name: "balanceOf",
        stateMutability: "view",
        inputs: [{ name: "account", type: "address" }],
        outputs: [{ type: "uint256" }],
      },
    ],
    functionName: "balanceOf",
    args: [who],
  });
}

async function authorizationState(
  client: ReturnType<typeof createPublicClient>,
  authorizer: `0x${string}`,
  nonce: Hex,
): Promise<boolean> {
  return client.readContract({
    address: G1_BASE_SEPOLIA_USDC,
    abi: [
      {
        type: "function",
        name: "authorizationState",
        stateMutability: "view",
        inputs: [
          { name: "authorizer", type: "address" },
          { name: "nonce", type: "bytes32" },
        ],
        outputs: [{ type: "bool" }],
      },
    ],
    functionName: "authorizationState",
    args: [authorizer, nonce],
  });
}

async function main(): Promise<void> {
  const live =
    process.env.AGENTHIRE_CONFIRM_LIVE_PAID_X402 === "YES" &&
    process.argv.includes("--live");

  if (!live) {
    console.log(
      JSON.stringify({
        ok: true,
        prepared: true,
        livePaid: false,
        note: "Live requires --live + AGENTHIRE_CONFIRM_LIVE_PAID_X402=YES",
      }),
    );
    return;
  }

  mkdirSync(OUT, { recursive: true });
  const tokenFile = process.env.AGENTHIRE_EIP3009_SIGNER_TOKEN_FILE?.trim();
  const baseUrl = process.env.AGENTHIRE_SIGNER_HTTP_BASE_URL?.trim();
  if (!tokenFile || !baseUrl) {
    fail(2, {
      ok: false,
      reason: "live_requires_token_file_and_signer_base_url",
    });
  }

  const product = readEip3009SessionProduct();
  if (product.signerRuntimeStatus !== "armed") {
    fail(2, { ok: false, reason: "product_signer_not_armed" });
  }
  if (!product.sessionAddress || !product.sessionId) {
    fail(2, { ok: false, reason: "product_missing_session" });
  }
  const session = getAddress(product.sessionAddress);
  const payTo = getAddress(G1_APPROVED_RECIPIENT);

  const client = createPublicClient({
    chain: baseSepolia,
    transport: http(RPC),
  });

  const unpaid = await fetch(G1_SERVICE_ENDPOINT, {
    headers: { accept: "application/json" },
  });
  const envelope = (await unpaid.json()) as PaymentRequiredEnvelope;
  const selected = selectAuthorizedExactOffer(envelope);
  if (!selected.ok) {
    fail(2, {
      ok: false,
      reason: selected.reason,
      matchCount: selected.matchCount,
    });
  }

  const token = readTokenFile(tokenFile);
  const signerClient = createSignerHttpClient({
    baseUrl,
    serviceToken: token,
  });
  const st = await signerClient.status();
  const nowUnix = Math.floor(Date.now() / 1000);
  if (!st.enabled || !st.armed) {
    fail(2, { ok: false, reason: "signer_not_enabled" });
  }
  if (getAddress(st.sessionAddress) !== session) {
    fail(2, { ok: false, reason: "signer_session_mismatch" });
  }
  if (st.ledgerState !== "active") {
    fail(2, { ok: false, reason: `ledger_not_active:${st.ledgerState}` });
  }
  if (nowUnix >= st.expiresAtUnix) {
    fail(2, { ok: false, reason: "signer_expired" });
  }

  const preSession = await usdcBalance(client, session);
  const prePayTo = await usdcBalance(client, payTo);
  const preEth = await client.getBalance({ address: session });
  writeFileSync(
    join(OUT, "phase2-pre-balances.json"),
    `${JSON.stringify(
      {
        probedAtAsiaShanghai: cstNow(),
        session,
        payTo,
        sessionUsdcAtomic: preSession.toString(),
        payToUsdcAtomic: prePayTo.toString(),
        sessionEthWei: preEth.toString(),
      },
      null,
      2,
    )}\n`,
  );
  if (preSession !== 1000n) {
    fail(2, {
      ok: false,
      reason: `pre_balance_not_1000:${preSession.toString()}`,
    });
  }

  const stateDir =
    process.env.AGENTHIRE_EIP3009_STATE_DIR?.trim() ||
    defaultEip3009RuntimeStateDir();
  const ledgerDir = runtimeLedgerDir(stateDir);

  const result = await runAutonomousEip3009Hire({
    mode: "live_paid",
    livePaidConfirm: true,
    sessionId: product.sessionId,
    sessionAddress: session,
    signer: signerClient.asConstrainedSigner(),
    ledgerDir,
    envelope,
    sellerUrl: G1_SERVICE_ENDPOINT,
    disableSigner: async (reason) => {
      await signerClient.disable(reason);
    },
    verifySettlementOnChain: async (txHash) => {
      const hash = txHash as Hex;
      // Wait briefly for inclusion if needed
      let receipt = null as Awaited<
        ReturnType<typeof client.getTransactionReceipt>
      > | null;
      for (let i = 0; i < 20; i++) {
        try {
          receipt = await client.getTransactionReceipt({ hash });
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
      if (!receipt) {
        return { ok: false, details: { reason: "receipt_not_found" } };
      }
      if (receipt.status !== "success") {
        return {
          ok: false,
          details: { reason: "tx_reverted", status: receipt.status },
        };
      }
      const transfers = [];
      for (const log of receipt.logs) {
        if (getAddress(log.address) !== getAddress(G1_BASE_SEPOLIA_USDC)) {
          continue;
        }
        try {
          const decoded = decodeEventLog({
            abi: [TRANSFER],
            data: log.data,
            topics: log.topics,
          });
          if (decoded.eventName !== "Transfer") continue;
          const args = decoded.args as {
            from: `0x${string}`;
            to: `0x${string}`;
            value: bigint;
          };
          transfers.push({
            from: getAddress(args.from),
            to: getAddress(args.to),
            value: args.value.toString(),
          });
        } catch {
          /* ignore non-transfer */
        }
      }
      const match = transfers.find(
        (t) =>
          t.from === session &&
          t.to === payTo &&
          t.value === "1000",
      );
      const details = {
        chainId: await client.getChainId(),
        blockNumber: receipt.blockNumber.toString(),
        status: receipt.status,
        transfers,
        matchedTransfer: match ?? null,
        token: G1_BASE_SEPOLIA_USDC,
      };
      return { ok: Boolean(match) && (await client.getChainId()) === 84532, details };
    },
  });

  // Post reconcile (always; read-only)
  const postSession = await usdcBalance(client, session);
  const postPayTo = await usdcBalance(client, payTo);
  const postEth = await client.getBalance({ address: session });
  let authState: boolean | null = null;
  const settleTx = result.settlement.txHash;
  // Try to recover nonce from evidence if present — otherwise skip
  try {
    const ev = result.evidence as {
      verifyDetails?: { matchedTransfer?: unknown };
      paymentResponse?: { transaction?: string };
    };
    void ev;
  } catch {
    /* ignore */
  }

  // Read ledger for attempt / try authorizationState if we can get nonce from runner internals — not always available in redacted evidence.
  const ledger = readDurableLedger(product.sessionId, ledgerDir);

  const postBalances = {
    probedAtAsiaShanghai: cstNow(),
    sessionUsdcAtomic: postSession.toString(),
    payToUsdcAtomic: postPayTo.toString(),
    sessionEthWei: postEth.toString(),
    sessionDeltaUsdc: (postSession - preSession).toString(),
    payToDeltaUsdc: (postPayTo - prePayTo).toString(),
    authorizationState: authState,
    ledgerState: ledger?.state ?? null,
    attemptId: ledger?.attemptId ?? null,
  };
  writeFileSync(
    join(OUT, "phase2-post-balances.json"),
    `${JSON.stringify(postBalances, null, 2)}\n`,
  );

  writeFileSync(
    join(OUT, "phase2-live-hire-result.json"),
    `${JSON.stringify(result, null, 2)}\n`,
  );

  // Update product (no secrets)
  const outcome =
    result.ok && result.settlement.verifiedOnChain
      ? "SUCCESS"
      : result.ledgerState === "disabled_uncertain"
        ? "UNCERTAIN"
        : "FAILED";

  writeEip3009SessionProduct({
    signerRuntimeStatus: "disabled",
    oneShotExecutionStatus:
      outcome === "SUCCESS" ? "completed" : "disabled_uncertain",
    status: outcome === "SUCCESS" ? "completed" : "disabled_uncertain",
    settlementResult:
      outcome === "SUCCESS"
        ? `settled tx ${settleTx} (independent x402 interoperability — NOT ERC-8004-linked)`
        : `outcome=${outcome} reason=${result.reason ?? "n/a"}`,
    remainingSessionBalanceLabel: `Residual USDC atomic=${postSession.toString()}`,
  });

  let signerAfter = null as unknown;
  try {
    signerAfter = await signerClient.status();
  } catch (e) {
    signerAfter = {
      unreachable: true,
      error: e instanceof Error ? e.message : String(e),
    };
  }

  const summary = {
    probedAtAsiaShanghai: cstNow(),
    outcome,
    label:
      "Independent x402 interoperability — NOT verified ERC-8004 identity-linked hiring",
    ok: result.ok,
    reason: result.reason ?? null,
    txHash: settleTx,
    httpStatus: result.httpStatus,
    ledgerState: ledger?.state ?? result.ledgerState,
    sessionUsdcResidualAtomic: postSession.toString(),
    payToDeltaUsdc: (postPayTo - prePayTo).toString(),
    signerAfter,
    paidPostSubmitted: result.paidPostSubmitted,
    secrets: "never_printed",
  };
  writeFileSync(
    join(OUT, "phase2-outcome-summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
  );

  console.log(JSON.stringify(summary));
  process.exit(outcome === "SUCCESS" ? 0 : 1);
}

main().catch((e) =>
  fail(1, { ok: false, reason: e instanceof Error ? e.message : String(e) }),
);
