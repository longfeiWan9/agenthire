/**
 * D9.3-B Stage 1 — Final preflight (READ_ONLY).
 *
 * Public payer balances + unpaid Jambo probe + draft proposal.
 * NO_PRIVATE_KEYS / NO_REAL_SIGNING / NO_LIVE_PAYMENT / NO_EXCEPTION_ACTIVATION.
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getAddress, isAddress } from "viem";
import { createReadOnlyClient } from "../config/rpc.ts";
import { BASE_SEPOLIA_CHAIN_ID } from "../config/chains.ts";
import {
  assessPublicPayer,
  assertLiveExecutionClosed,
  buildDraftJamboExecutionProposal,
  CLOSED_LIVE_EXECUTION_GATE,
  compareOfferToJamboScope,
  createInactiveJamboExperimentalPermission,
  DRAFT_EXECUTION_PROPOSAL_LABEL,
  evaluateExperimentalPermission,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
} from "../payment/execution-prep/index.ts";
import { APPROVED_SEPOLIA_TEST_USDC } from "../x402/challenge-types.ts";

const EVIDENCE = join(process.cwd(), "docs/day9/evidence/d93b");
const PUBLIC_PAYER =
  process.env.AGENTHIRE_PUBLIC_PAYER_ADDRESS?.trim() ||
  "0xd388aB098ed3E84c0D808776440B48F685198498";

function approvalFingerprint(fields: Record<string, unknown>): string {
  return createHash("sha256")
    .update(JSON.stringify(fields), "utf8")
    .digest("hex");
}

async function freshUnpaid(): Promise<{
  probed: boolean;
  httpStatus: number | null;
  envelopePath: string;
  note: string;
}> {
  mkdirSync(EVIDENCE, { recursive: true });
  const headersPath = join(EVIDENCE, "d93b-jambo-unpaid.headers.txt");
  const bodyPath = join(EVIDENCE, "d93b-jambo-unpaid.body.bin");
  const decodedPath = join(
    EVIDENCE,
    "d93b-jambo-unpaid.payment-required.decoded.json",
  );
  try {
    const res = await fetch(JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
      redirect: "manual",
    });
    writeFileSync(
      headersPath,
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
        envelopePath: decodedPath,
        note: "no PAYMENT-REQUIRED header",
      };
    }
    const pad = "=".repeat((4 - (pr.length % 4)) % 4);
    const json = Buffer.from(
      pr.replace(/-/g, "+").replace(/_/g, "/") + pad,
      "base64",
    ).toString("utf8");
    const envelope = JSON.parse(json);
    writeFileSync(decodedPath, `${JSON.stringify(envelope, null, 2)}\n`);
    return {
      probed: true,
      httpStatus: res.status,
      envelopePath: decodedPath,
      note: "fresh unpaid probe saved",
    };
  } catch (err) {
    return {
      probed: false,
      httpStatus: null,
      envelopePath: decodedPath,
      note: `probe failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function main(): Promise<void> {
  mkdirSync(EVIDENCE, { recursive: true });
  assertLiveExecutionClosed(CLOSED_LIVE_EXECUTION_GATE);

  if (!isAddress(PUBLIC_PAYER)) {
    throw new Error(`Invalid AGENTHIRE_PUBLIC_PAYER_ADDRESS: ${PUBLIC_PAYER}`);
  }
  const payer = getAddress(PUBLIC_PAYER) as `0x${string}`;

  const client = createReadOnlyClient(BASE_SEPOLIA_CHAIN_ID);
  const chainId = await client.getChainId();
  const block = await client.getBlock({ blockTag: "latest" });
  const assessment = await assessPublicPayer({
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
    usdcAddress: APPROVED_SEPOLIA_TEST_USDC,
  });

  const usdcOk =
    assessment.status === "DESIGNATED_PUBLIC" &&
    assessment.usdcAtomic != null &&
    BigInt(assessment.usdcAtomic) >= 1000n;
  const ethOk =
    assessment.status === "DESIGNATED_PUBLIC" &&
    assessment.ethWei != null &&
    BigInt(assessment.ethWei) > 0n;

  const payerEvidence = {
    address: payer,
    chainId,
    expectedChainId: 84532,
    chainIdOk: chainId === 84532,
    blockNumber: block.number?.toString() ?? null,
    blockHash: block.hash,
    blockTimestamp: block.timestamp
      ? new Date(Number(block.timestamp) * 1000).toISOString()
      : null,
    ethWei: assessment.status === "DESIGNATED_PUBLIC" ? assessment.ethWei : null,
    usdcAtomic:
      assessment.status === "DESIGNATED_PUBLIC" ? assessment.usdcAtomic : null,
    usdcSufficientFor1000Atomic: usdcOk,
    ethPresent: ethOk,
    assessment,
  };
  writeFileSync(
    join(EVIDENCE, "d93b-payer-balance.json"),
    `${JSON.stringify(payerEvidence, null, 2)}\n`,
  );

  const wiring = {
    operatorControlledSigner: "createOperatorControlledSignerAdapter — gate-closed refuses",
    submitLivePaidAuthorizedBranch:
      "implemented: single fetch when gate.open && livePaymentAuthorized; Stage 1 gate closed",
    attemptReservation: "approvalFingerprint + wx exclusive lock; maxAttempts=1",
    settlementVerification:
      "verifySettlementLiveReadonly: chainId, success receipt, asset, payer, payTo, amount, attemptId",
    jamboValidation: "validateJamboDemoResponse conservative JSON object",
    liveExecutionGate: CLOSED_LIVE_EXECUTION_GATE,
    optionBActive: false,
  };
  writeFileSync(
    join(EVIDENCE, "d93b-wiring-review.json"),
    `${JSON.stringify(wiring, null, 2)}\n`,
  );

  const probe = await freshUnpaid();
  if (!probe.probed || !existsSync(probe.envelopePath)) {
    writeFileSync(
      join(EVIDENCE, "d93b-stop.json"),
      `${JSON.stringify({ stop: "PROBE_FAILED", probe }, null, 2)}\n`,
    );
    console.log(JSON.stringify({ stop: "PROBE_FAILED", probe }, null, 2));
    process.exitCode = 2;
    return;
  }
  const envelope = JSON.parse(readFileSync(probe.envelopePath, "utf8"));
  const offer = envelope.accepts?.[0] ?? {};
  const scope = compareOfferToJamboScope(offer);
  const payToChecksum = getAddress(String(offer.payTo));
  writeFileSync(
    join(EVIDENCE, "d93b-offer-scope-compare.json"),
    `${JSON.stringify({ probe, scope, payToChecksum }, null, 2)}\n`,
  );
  if (scope.materialChange) {
    writeFileSync(
      join(EVIDENCE, "d93b-stop.json"),
      `${JSON.stringify({ stop: "MATERIAL_OFFER_CHANGE", scope }, null, 2)}\n`,
    );
    console.log(JSON.stringify({ stop: "MATERIAL_OFFER_CHANGE", scope }, null, 2));
    process.exitCode = 2;
    return;
  }

  const fp = approvalFingerprint({
    payer,
    network: "eip155:84532",
    endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
    method: "GET",
    asset: JAMBO_SEPOLIA_SMOKE_SCOPE.asset,
    amountAtomic: "1000",
    payTo: payToChecksum,
    maxSignedAttempts: 1,
    maxPaidRequests: 1,
    stage: "d9.3b-stage1",
  });

  const proposal = buildDraftJamboExecutionProposal({
    payerAddress: payer,
    payerAssessment: assessment,
  });

  const payerBoundProposal = {
    ...proposal,
    label: DRAFT_EXECUTION_PROPOSAL_LABEL,
    approvalFingerprint: fp,
    maxSignedAttempts: 1,
    maxPaidRequests: 1,
    validityConstraints: {
      network: "eip155:84532",
      amountAtomicExact: "1000",
      maxAmountAtomic: "1000",
      scheme: "exact",
      eip3009: "sdk-default-absent",
      singleAttempt: true,
    },
    registeredIdentity: {
      agentId: "368",
      registry: JAMBO_SEPOLIA_SMOKE_SCOPE.registryAddress,
      owner: "0xd66daf5aa13EBC65C658DC45A9424CEF6AE17cf2",
      agentWallet: "0xd66daf5aa13EBC65C658DC45A9424CEF6AE17cf2",
      registrationMetadataDiscrepancy: "agentJson STALE_vs_onchain_368",
    },
    verifiedTokenBalance: {
      usdcAtomic:
        assessment.status === "DESIGNATED_PUBLIC" ? assessment.usdcAtomic : null,
      ethWei:
        assessment.status === "DESIGNATED_PUBLIC" ? assessment.ethWei : null,
      sufficientUsdcForExact1000: usdcOk,
    },
    expectedServiceResponse:
      "HTTP 200 application/json non-empty object; does not prove settlement",
    settlementVerificationProcedure: [
      "decode PAYMENT-RESPONSE if present (informational only)",
      "read tx receipt via Base Sepolia public client",
      "require status=success",
      "require chainId=84532",
      "require ERC-20 Transfer of asset to payTo for amountAtomic=1000 from designated payer",
      "correlate ledger attemptId",
      "never claim settlement from mock/PAYMENT-RESPONSE alone",
    ],
    risksNotAcceptedByAgent: {
      facilitator: "FACILITATOR_UNVERIFIED — operator must accept separately",
      recipient: "UNDOCUMENTED_PAYTO — operator must accept separately",
      registrationMetadata: "STALE_vs_onchain_368",
    },
    operatorConfig: {
      envPublicPayer: `AGENTHIRE_PUBLIC_PAYER_ADDRESS=${payer}`,
      futureExecutionCommand:
        "pnpm demo:jambo:live-execute  # Stage 2 only after human auth — NOT RUN in Stage 1",
      signerConfiguration:
        "Operator injects LocalAccount/private key into createOperatorControlledSignerAdapter backend in a local shell/env outside this coding agent. Do not paste keys into chat, repo, or Agent Store. Coding agent must never load AGENTHIRE_*_PRIVATE_KEY.",
    },
  };

  writeFileSync(
    join(EVIDENCE, "d93b-draft-payer-bound-proposal.json"),
    `${JSON.stringify(payerBoundProposal, null, 2)}\n`,
  );

  const permission = createInactiveJamboExperimentalPermission();
  const experimental = evaluateExperimentalPermission(permission);

  const summary = {
    stage: "D9.3-B Stage 1 Final Preflight",
    label: DRAFT_EXECUTION_PROPOSAL_LABEL,
    authorized: false,
    optionBActive: false,
    liveExecutionGateOpen: false,
    payer: payerEvidence,
    wiring,
    probe,
    scope,
    approvalFingerprint: fp,
    experimentalAllowed: experimental.allowed,
    blockers: [
      ...(usdcOk ? [] : ["USDC balance < 1000 atomic"]),
      ...(ethOk ? [] : ["ETH balance is zero (gas for facilitator path may still be needed off-path)"]),
      "Human must authorize Option B risks (facilitator + recipient) separately",
      "Human must open live execution gate",
      "Operator must inject signer locally without exposing credentials",
      "Stage 2 live execute not authorized",
    ],
    stop: "AWAITING_HUMAN_AUTHORIZATION",
  };
  writeFileSync(
    join(EVIDENCE, "d93b-stage1-summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
  );
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
