/**
 * D12.3-B Stage B1 — Final live UI preparation evidence.
 *
 * Handler-chain proof beyond assessor · quote freshness (≤1 unpaid if stale) ·
 * read-only payer reconfirm · one-shot permission binding prepared (inactive) ·
 * Stage B1 authorization matrix + GO/NO-GO.
 *
 * NO signing · NO executable signing data to real wallet · NO paid request ·
 * GATE_CLOSED · OPTION_B_INACTIVE · STOP before B2.
 */

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getAddress, isAddress } from "viem";
import { createReadOnlyClient } from "../config/rpc.ts";
import { BASE_SEPOLIA_CHAIN_ID } from "../config/chains.ts";
import {
  assessLiveUiPath,
  assessPublicPayer,
  assertLiveExecutionClosed,
  CLOSED_LIVE_EXECUTION_GATE,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  LIVE_UI_HANDLER_CHAIN,
  LIVE_UI_PATH_STEPS,
  prepareOneShotPermissionBinding,
  proveLiveUiHandlerChain,
  validateLiveJamboQuoteForUi,
} from "../payment/execution-prep/index.ts";
import type { PaymentRequiredEnvelope } from "../payment/x402-buyer/types.ts";
import {
  actionAssessLiveBrowserX402UiPath,
  actionProveLiveBrowserX402HandlerChain,
} from "../ui/browser-x402-actions.ts";

const EVIDENCE = join(process.cwd(), "docs/day12/evidence/d123b");
const A2_EVIDENCE = join(process.cwd(), "docs/day12/evidence/d123a2");
const PUBLIC_PAYER =
  process.env.AGENTHIRE_PUBLIC_PAYER_ADDRESS?.trim() ||
  "0xd388aB098ed3E84c0D808776440B48F685198498";

/** Quotes older than this are considered stale (Jambo maxTimeoutSeconds=300). */
const QUOTE_FRESHNESS_MS = 240_000;

function writeJson(name: string, value: unknown): void {
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, name), `${JSON.stringify(value, null, 2)}\n`);
}

function writeText(name: string, value: string): void {
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(
    join(EVIDENCE, name),
    value.endsWith("\n") ? value : `${value}\n`,
  );
}

function formatCst(now: Date): string {
  return (
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(now) + " CST (Asia/Shanghai, UTC+8)"
  );
}

function loadA2QuoteMeta(): {
  timestampIso: string | null;
  envelope: PaymentRequiredEnvelope | null;
  ageMs: number | null;
  stale: boolean;
} {
  const metaPath = join(A2_EVIDENCE, "d123a2-unpaid-probe-meta.json");
  const decodedPath = join(
    A2_EVIDENCE,
    "d123a2-jambo-unpaid.payment-required.decoded.json",
  );
  if (!existsSync(metaPath) || !existsSync(decodedPath)) {
    return { timestampIso: null, envelope: null, ageMs: null, stale: true };
  }
  const meta = JSON.parse(readFileSync(metaPath, "utf8")) as {
    timestampIso?: string;
  };
  const envelope = JSON.parse(
    readFileSync(decodedPath, "utf8"),
  ) as PaymentRequiredEnvelope;
  const timestampIso = meta.timestampIso ?? null;
  if (!timestampIso) {
    return { timestampIso: null, envelope, ageMs: null, stale: true };
  }
  const ageMs = Date.now() - Date.parse(timestampIso);
  return {
    timestampIso,
    envelope,
    ageMs,
    stale: !Number.isFinite(ageMs) || ageMs > QUOTE_FRESHNESS_MS,
  };
}

async function freshUnpaidOnce(): Promise<{
  probed: boolean;
  httpStatus: number | null;
  timestampIso: string;
  timestampCst: string;
  envelope: PaymentRequiredEnvelope | null;
  note: string;
}> {
  mkdirSync(EVIDENCE, { recursive: true });
  const now = new Date();
  const timestampIso = now.toISOString();
  const timestampCst = formatCst(now);

  try {
    const res = await fetch(JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
      redirect: "manual",
    });
    writeText(
      "b1-jambo-unpaid.headers.txt",
      [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n") + "\n",
    );
    writeFileSync(
      join(EVIDENCE, "b1-jambo-unpaid.body.bin"),
      Buffer.from(await res.arrayBuffer()),
    );
    const pr =
      res.headers.get("PAYMENT-REQUIRED") ??
      res.headers.get("payment-required");
    if (!pr) {
      return {
        probed: true,
        httpStatus: res.status,
        timestampIso,
        timestampCst,
        envelope: null,
        note: "no PAYMENT-REQUIRED header",
      };
    }
    const pad = "=".repeat((4 - (pr.length % 4)) % 4);
    const json = Buffer.from(
      pr.replace(/-/g, "+").replace(/_/g, "/") + pad,
      "base64",
    ).toString("utf8");
    const envelope = JSON.parse(json) as PaymentRequiredEnvelope;
    writeJson("b1-jambo-unpaid.payment-required.decoded.json", envelope);
    return {
      probed: true,
      httpStatus: res.status,
      timestampIso,
      timestampCst,
      envelope,
      note: "fresh unpaid probe saved (single B1 attempt)",
    };
  } catch (err) {
    return {
      probed: false,
      httpStatus: null,
      timestampIso,
      timestampCst,
      envelope: null,
      note: `probe failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function main(): Promise<void> {
  mkdirSync(EVIDENCE, { recursive: true });
  assertLiveExecutionClosed(CLOSED_LIVE_EXECUTION_GATE);

  // --- Task A: handler chain proof beyond assessor ---
  const handlerProof = await proveLiveUiHandlerChain();
  writeJson("b1-handler-chain-proof.json", {
    ...handlerProof,
    handlers: LIVE_UI_HANDLER_CHAIN,
  });
  const handlerAction = await actionProveLiveBrowserX402HandlerChain({});
  writeJson("b1-handler-chain-action.json", handlerAction);

  if (
    !handlerProof.beyondAssessor ||
    handlerProof.assessorAlone ||
    !handlerAction.ok ||
    handlerProof.realWalletTypedDataIssued ||
    handlerProof.signed ||
    handlerProof.paid
  ) {
    writeJson("b1-stop.json", {
      stop: true,
      reason: "HANDLER_CHAIN_PROOF_FAIL",
      handlerProof,
      handlerAction,
    });
    console.log(
      JSON.stringify(
        { ok: false, stop: "HANDLER_CHAIN_PROOF_FAIL", handlerAction },
        null,
        2,
      ),
    );
    process.exitCode = 2;
    return;
  }

  // --- Task B: quote freshness (≤1 new unpaid if A2 stale) ---
  const a2 = loadA2QuoteMeta();
  writeJson("b1-quote-freshness-decision.json", {
    a2TimestampIso: a2.timestampIso,
    a2AgeMs: a2.ageMs,
    freshnessWindowMs: QUOTE_FRESHNESS_MS,
    stale: a2.stale,
    refreshAllowedMax: 1,
    decision: a2.stale ? "REFRESH_ONCE" : "REUSE_A2",
  });

  let envelope: PaymentRequiredEnvelope | null = null;
  let quoteTimestampIso: string;
  let quoteTimestampCst: string;
  let unpaidAttempts = 0;
  let httpStatus: number | null = null;
  let quoteSource: "a2-reused" | "b1-refresh" = "a2-reused";

  if (!a2.stale && a2.envelope) {
    envelope = a2.envelope;
    quoteTimestampIso = a2.timestampIso!;
    quoteTimestampCst = formatCst(new Date(quoteTimestampIso));
    writeJson("b1-unpaid-probe-meta.json", {
      probed: false,
      reusedA2: true,
      httpStatus: 402,
      timestampIso: quoteTimestampIso,
      timestampCst: quoteTimestampCst,
      note: "A2 unpaid quote still within freshness window — no new challenge",
      endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
      method: JAMBO_SEPOLIA_SMOKE_SCOPE.method,
      maxAttemptsUsed: 0,
      signed: false,
      paid: false,
    });
  } else {
    const probe = await freshUnpaidOnce();
    unpaidAttempts = 1;
    quoteSource = "b1-refresh";
    envelope = probe.envelope;
    quoteTimestampIso = probe.timestampIso;
    quoteTimestampCst = probe.timestampCst;
    httpStatus = probe.httpStatus;
    writeJson("b1-unpaid-probe-meta.json", {
      probed: probe.probed,
      reusedA2: false,
      httpStatus: probe.httpStatus,
      timestampIso: probe.timestampIso,
      timestampCst: probe.timestampCst,
      note: probe.note,
      endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
      method: JAMBO_SEPOLIA_SMOKE_SCOPE.method,
      maxAttemptsUsed: 1,
      signed: false,
      paid: false,
      a2WasStale: true,
      a2AgeMs: a2.ageMs,
    });
  }

  if (!envelope) {
    writeJson("b1-stop.json", {
      stop: true,
      reason: "NO_PAYMENT_REQUIRED_ENVELOPE",
      unpaidAttempts,
    });
    console.log(
      JSON.stringify(
        { ok: false, stop: "NO_PAYMENT_REQUIRED_ENVELOPE", unpaidAttempts },
        null,
        2,
      ),
    );
    process.exitCode = 2;
    return;
  }

  const quote = validateLiveJamboQuoteForUi(envelope);
  writeJson("b1-quote-wire-validation.json", quote);

  if (!quote.ok || quote.stop || !quote.amountMatchesScope) {
    writeJson("b1-stop.json", {
      stop: true,
      reason: "AMOUNT_OR_WIRE_SCOPE_FAIL",
      quote,
    });
    console.log(
      JSON.stringify(
        { ok: false, stop: "AMOUNT_OR_WIRE_SCOPE_FAIL", quote },
        null,
        2,
      ),
    );
    process.exitCode = 2;
    return;
  }

  // --- Task C: payer/network reconfirm (read-only) ---
  let payerAssessment = null;
  if (isAddress(PUBLIC_PAYER)) {
    const payer = getAddress(PUBLIC_PAYER) as `0x${string}`;
    try {
      const client = createReadOnlyClient(BASE_SEPOLIA_CHAIN_ID);
      const chainId = await client.getChainId();
      const block = await client.getBlock({ blockTag: "latest" });
      payerAssessment = await assessPublicPayer({
        address: payer,
        reader: {
          getBalance: (args) => client.getBalance(args),
          readContract: (args) =>
            client.readContract({
              address: args.address,
              abi: args.abi as never,
              functionName: args.functionName as "balanceOf",
              args: args.args as never,
            }),
        },
      });
      writeJson("b1-payer-readiness.json", {
        payerAssessment,
        chainId,
        latestBlock: {
          number: block.number?.toString() ?? null,
          timestamp: block.timestamp?.toString() ?? null,
        },
        network: "eip155:84532",
        readOnly: true,
        signed: false,
        reconfirmed: true,
      });
    } catch (err) {
      payerAssessment = await assessPublicPayer({
        address: PUBLIC_PAYER,
        reader: null,
      });
      writeJson("b1-payer-readiness.json", {
        payerAssessment,
        rpcError: err instanceof Error ? err.message : String(err),
        readOnly: true,
        signed: false,
        reconfirmed: false,
      });
    }
  } else {
    writeJson("b1-payer-readiness.json", {
      payerAssessment: await assessPublicPayer({ address: null }),
      note: "invalid AGENTHIRE_PUBLIC_PAYER_ADDRESS",
    });
  }

  // --- Task D: one-shot permission binding prepared (gate CLOSED) ---
  const oneShot = prepareOneShotPermissionBinding({
    quoteAmountAtomic: quote.amountAtomic!,
    wirePayTo: quote.wirePayTo!,
    wireAsset: quote.wireAsset!,
    quoteTimestampIso,
  });
  writeJson("b1-one-shot-permission-binding.json", {
    ...oneShot,
    experimental: {
      active: oneShot.experimental.active,
      paymentReady: oneShot.experimental.paymentReady,
      optionBLabel: oneShot.experimental.optionBLabel,
      humanApprovalRef: oneShot.experimental.humanApprovalRef,
      facilitatorRiskAccepted: oneShot.experimental.facilitatorRisk.accepted,
      recipientRiskAccepted: oneShot.experimental.recipientRisk.accepted,
    },
  });

  // Live UI path assess still useful as secondary evidence (not sole proof).
  const pathAssessment = assessLiveUiPath({
    envelope,
    walletConnected: true,
    jamboNetworkReady: true,
  });
  writeJson("b1-live-ui-path-assessment.json", {
    ...pathAssessment,
    steps: LIVE_UI_PATH_STEPS,
  });
  const assessAction = await actionAssessLiveBrowserX402UiPath({
    envelope,
    walletConnected: true,
    jamboNetworkReady: true,
  });
  writeJson("b1-live-ui-path-action.json", assessAction);

  // --- Tasks E/F + exact Stage B1 authorization matrix ---
  const stageB1Matrix = {
    label: "D12.3-B Stage B1 authorization matrix",
    stage: "B1",
    gateMustOpenExplicitly: true,
    currentGateOpen: CLOSED_LIVE_EXECUTION_GATE.open,
    optionBActive: CLOSED_LIVE_EXECUTION_GATE.optionBActive,
    experimentalActive: oneShot.experimentalActive,
    experimentalAllowed: oneShot.experimentalAllowed,
    oneShotPermissionPrepared: oneShot.prepared,
    oneShotPermissionActive: oneShot.active,
    poWalletConnect: "ACCEPTED",
    poWalletConnectAuthorizesSignPay: false,
    required: {
      poLiveAuthorization: "REQUIRED — not granted in B1 (B2 only)",
      newApprovalFingerprint: oneShot.draftApprovalFingerprint,
      historicalFingerprintsForbidden:
        oneShot.historicalFingerprintsForbidden,
      scope: oneShot.scope,
      durablePreSignReserve: true,
      eip712CryptoVerify: true,
      oneShotAttemptLedger: true,
      controlledLiveTransportMax1: true,
      settlementVerifierIndependent: true,
      browserWalletConnectObserved: "ACCEPTED",
      handlerChainBeyondAssessor: true,
      realSigning: "STAGE_B2_ONLY",
      paidRequest: "STAGE_B2_ONLY",
      executableSigningDataToRealWallet: "FORBIDDEN_IN_B1",
      gateOpen: "FORBIDDEN_IN_B1",
    },
    b1Proofs: {
      handlerChainBeyondAssessor: handlerProof.beyondAssessor,
      assessorAlone: false,
      authorizeDisabled: true,
      quoteAmountAtomic: quote.amountAtomic,
      quoteOk: quote.ok,
      quoteSource,
      unpaidAttempts,
      oneShotPreparedInactive: oneShot.prepared && !oneShot.active,
      realWalletTypedDataIssued: false,
      signatureRequested: false,
      signed: false,
      paid: false,
    },
    goNoGo: handlerProof.stageB1Ready && quote.ok && oneShot.prepared
      ? "CONDITIONAL_GO_SUBJECT_TO_PO_STAGE_B2_AUTH"
      : "NO_GO",
    b1Signed: false,
    b1Paid: false,
    stopBeforeB2: true,
  };
  writeJson("b1-stage-b1-auth-matrix.json", stageB1Matrix);

  const summary = {
    ok: true,
    mode: "D12.3-B_STAGE_B1_PREFLIGHT",
    handlerChain: {
      beyondAssessor: handlerProof.beyondAssessor,
      assessorAlone: false,
      handlerCount: handlerProof.handlerCount,
      authorizeDisabled: handlerProof.authorizeDisabled,
      liveTransportRefusesClosedGate:
        handlerProof.liveTransportRefusesClosedGate,
      actionOk: handlerAction.ok,
    },
    quote: {
      ok: quote.ok,
      amountAtomic: quote.amountAtomic,
      wirePayTo: quote.wirePayTo,
      wireAsset: quote.wireAsset,
      source: quoteSource,
      timestampCst: quoteTimestampCst,
      unpaidAttempts,
      httpStatus,
    },
    oneShot: {
      prepared: oneShot.prepared,
      active: oneShot.active,
      draftApprovalFingerprint: oneShot.draftApprovalFingerprint,
    },
    poWalletConnect: "ACCEPTED",
    gateOpen: false,
    optionBActive: false,
    realWalletTypedDataIssued: false,
    signatureRequested: false,
    signed: false,
    paid: false,
    goNoGo: stageB1Matrix.goNoGo,
    stopBeforeB2: true,
    evidenceDir: EVIDENCE,
  };
  writeJson("b1-preflight-summary.json", summary);
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
