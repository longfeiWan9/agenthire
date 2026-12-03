/**
 * D12.3-A2 — Fresh Jambo unpaid preflight + live UI path evidence.
 *
 * ≤1 unpaid challenge · quote/wire/amount validate · read-only payer ·
 * live UI path assess (beyond fixture). NO signing · NO paid request ·
 * GATE_CLOSED · OPTION_B_INACTIVE.
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, isAddress } from "viem";
import { createReadOnlyClient } from "../config/rpc.ts";
import { BASE_SEPOLIA_CHAIN_ID } from "../config/chains.ts";
import {
  assessLiveUiPath,
  assessPublicPayer,
  assertLiveExecutionClosed,
  CLOSED_LIVE_EXECUTION_GATE,
  createInactiveJamboExperimentalPermission,
  evaluateExperimentalPermission,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  LIVE_UI_PATH_STEPS,
  validateLiveJamboQuoteForUi,
} from "../payment/execution-prep/index.ts";
import type { PaymentRequiredEnvelope } from "../payment/x402-buyer/types.ts";
import { actionAssessLiveBrowserX402UiPath } from "../ui/browser-x402-actions.ts";

const EVIDENCE = join(process.cwd(), "docs/day12/evidence/d123a2");
const PUBLIC_PAYER =
  process.env.AGENTHIRE_PUBLIC_PAYER_ADDRESS?.trim() ||
  "0xd388aB098ed3E84c0D808776440B48F685198498";

function writeJson(name: string, value: unknown): void {
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, name), `${JSON.stringify(value, null, 2)}\n`);
}

function writeText(name: string, value: string): void {
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, name), value.endsWith("\n") ? value : `${value}\n`);
}

async function freshUnpaidOnce(): Promise<{
  probed: boolean;
  httpStatus: number | null;
  timestampIso: string;
  timestampCst: string;
  envelope: PaymentRequiredEnvelope | null;
  note: string;
  headersPath: string;
  bodyPath: string;
  decodedPath: string;
}> {
  mkdirSync(EVIDENCE, { recursive: true });
  const headersPath = join(EVIDENCE, "d123a2-jambo-unpaid.headers.txt");
  const bodyPath = join(EVIDENCE, "d123a2-jambo-unpaid.body.bin");
  const decodedPath = join(
    EVIDENCE,
    "d123a2-jambo-unpaid.payment-required.decoded.json",
  );
  const now = new Date();
  const timestampIso = now.toISOString();
  const timestampCst = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(now) + " CST (Asia/Shanghai, UTC+8)";

  try {
    const res = await fetch(JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
      redirect: "manual",
    });
    writeText(
      "d123a2-jambo-unpaid.headers.txt",
      [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n") + "\n",
    );
    writeFileSync(bodyPath, Buffer.from(await res.arrayBuffer()));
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
        headersPath,
        bodyPath,
        decodedPath,
      };
    }
    const pad = "=".repeat((4 - (pr.length % 4)) % 4);
    const json = Buffer.from(
      pr.replace(/-/g, "+").replace(/_/g, "/") + pad,
      "base64",
    ).toString("utf8");
    const envelope = JSON.parse(json) as PaymentRequiredEnvelope;
    writeJson(
      "d123a2-jambo-unpaid.payment-required.decoded.json",
      envelope,
    );
    return {
      probed: true,
      httpStatus: res.status,
      timestampIso,
      timestampCst,
      envelope,
      note: "fresh unpaid probe saved (single attempt)",
      headersPath,
      bodyPath,
      decodedPath,
    };
  } catch (err) {
    return {
      probed: false,
      httpStatus: null,
      timestampIso,
      timestampCst,
      envelope: null,
      note: `probe failed: ${err instanceof Error ? err.message : String(err)}`,
      headersPath,
      bodyPath,
      decodedPath,
    };
  }
}

async function main(): Promise<void> {
  mkdirSync(EVIDENCE, { recursive: true });
  assertLiveExecutionClosed(CLOSED_LIVE_EXECUTION_GATE);

  const experimental = createInactiveJamboExperimentalPermission();
  const experimentalEval = evaluateExperimentalPermission(experimental);

  const probe = await freshUnpaidOnce();
  writeJson("d123a2-unpaid-probe-meta.json", {
    probed: probe.probed,
    httpStatus: probe.httpStatus,
    timestampIso: probe.timestampIso,
    timestampCst: probe.timestampCst,
    note: probe.note,
    endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
    method: JAMBO_SEPOLIA_SMOKE_SCOPE.method,
    maxAttemptsUsed: 1,
    signed: false,
    paid: false,
  });

  if (!probe.envelope) {
    writeJson("d123a2-stop.json", {
      stop: true,
      reason: "NO_PAYMENT_REQUIRED_ENVELOPE",
      probe,
    });
    console.log(
      JSON.stringify(
        { ok: false, stop: "NO_PAYMENT_REQUIRED_ENVELOPE", probe },
        null,
        2,
      ),
    );
    process.exitCode = 2;
    return;
  }

  const quote = validateLiveJamboQuoteForUi(probe.envelope);
  writeJson("d123a2-quote-wire-validation.json", quote);

  if (!quote.ok || quote.stop || !quote.amountMatchesScope) {
    writeJson("d123a2-stop.json", {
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
      writeJson("d123a2-payer-readiness.json", {
        payerAssessment,
        chainId,
        latestBlock: {
          number: block.number?.toString() ?? null,
          timestamp: block.timestamp?.toString() ?? null,
        },
        network: "eip155:84532",
        readOnly: true,
        signed: false,
      });
    } catch (err) {
      payerAssessment = await assessPublicPayer({
        address: PUBLIC_PAYER,
        reader: null,
      });
      writeJson("d123a2-payer-readiness.json", {
        payerAssessment,
        rpcError: err instanceof Error ? err.message : String(err),
        readOnly: true,
        signed: false,
      });
    }
  } else {
    writeJson("d123a2-payer-readiness.json", {
      payerAssessment: await assessPublicPayer({ address: null }),
      note: "invalid AGENTHIRE_PUBLIC_PAYER_ADDRESS",
    });
  }

  const pathAssessment = assessLiveUiPath({
    envelope: probe.envelope,
    walletConnected: false,
    jamboNetworkReady: false,
  });
  writeJson("d123a2-live-ui-path-assessment.json", {
    ...pathAssessment,
    steps: LIVE_UI_PATH_STEPS,
  });

  const actionResult = await actionAssessLiveBrowserX402UiPath({
    envelope: probe.envelope,
    walletConnected: false,
    jamboNetworkReady: false,
  });
  writeJson("d123a2-live-ui-path-action.json", actionResult);

  const draftApprovalFingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        label: "D12.3-A2-DRAFT-NOT-AUTHORIZED",
        endpoint: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
        amount: quote.amountAtomic,
        wirePayTo: quote.wirePayTo,
        wireAsset: quote.wireAsset,
        timestampIso: probe.timestampIso,
        gateOpen: false,
      }),
      "utf8",
    )
    .digest("hex");

  const stageBMatrix = {
    label: "D12.3-B Stage B authorization matrix (NOT GRANTED)",
    gateMustOpenExplicitly: true,
    currentGateOpen: CLOSED_LIVE_EXECUTION_GATE.open,
    optionBActive: CLOSED_LIVE_EXECUTION_GATE.optionBActive,
    experimentalActive: experimental.active,
    experimentalAllowed: experimentalEval.allowed,
    required: {
      poLiveAuthorization: "REQUIRED — not granted in A2",
      newApprovalFingerprint: draftApprovalFingerprint,
      historicalFingerprintsForbidden: pathAssessment.historicalFingerprintsForbidden,
      scope: {
        providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
        network: JAMBO_SEPOLIA_SMOKE_SCOPE.network,
        method: JAMBO_SEPOLIA_SMOKE_SCOPE.method,
        endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
        amountAtomic: JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic,
        maxAttempts: 1,
      },
      durablePreSignReserve: true,
      eip712CryptoVerify: true,
      oneShotAttemptLedger: true,
      controlledLiveTransportMax1: true,
      settlementVerifierIndependent: true,
      browserWalletConnectObserved: "PO_REQUIRED",
      realSigning: "STAGE_B_ONLY",
      paidRequest: "STAGE_B_ONLY",
    },
    goNoGoSubjectToAuth: pathAssessment.allStepsWired && quote.ok
      ? "CONDITIONAL_GO_SUBJECT_TO_PO_STAGE_B_AUTH"
      : "NO_GO",
    a2Signed: false,
    a2Paid: false,
  };
  writeJson("d123a2-stage-b-auth-matrix.json", stageBMatrix);

  const summary = {
    ok: true,
    mode: "D12.3-A2_LIVE_UI_PREFLIGHT",
    probe: {
      httpStatus: probe.httpStatus,
      timestampCst: probe.timestampCst,
      note: probe.note,
    },
    quote: {
      ok: quote.ok,
      amountAtomic: quote.amountAtomic,
      wirePayTo: quote.wirePayTo,
      wireAsset: quote.wireAsset,
    },
    liveUiPath: {
      stepCount: pathAssessment.stepCount,
      beyondFixture: pathAssessment.beyondFixture,
      authorizeDisabled: pathAssessment.authorizeDisabled,
      stageBBlocked: pathAssessment.stageBBlocked,
      actionOk: actionResult.ok,
    },
    gateOpen: false,
    optionBActive: false,
    signed: false,
    paid: false,
    goNoGo: stageBMatrix.goNoGoSubjectToAuth,
    evidenceDir: EVIDENCE,
  };
  writeJson("d123a2-preflight-summary.json", summary);
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
