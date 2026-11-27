/**
 * D9.3-D Stage 2 — Corrected one-shot external x402 payment.
 *
 * NEW fingerprint only. Prior Stage 2 fingerprint is CONSUMED — never replay.
 * Max 1 sign + 1 paid. Wire accepted.payTo/asset must match advertised before submit.
 * Never prints private keys. Missing key → AWAITING_OPERATOR.
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getAddress, isAddress, isAddressEqual } from "viem";
import { createReadOnlyClient } from "../config/rpc.ts";
import { BASE_SEPOLIA_CHAIN_ID } from "../config/chains.ts";
import {
  assessPublicPayer,
  awaitingOperatorHandoffInstructions,
  compareOfferToJamboScope,
  createActiveJamboExperimentalPermission,
  createControlledPaidTransport,
  createInactiveJamboExperimentalPermission,
  createOperatorControlledSignerAdapter,
  createOperatorSignerBackendFromEnv,
  deactivateExperimentalPermission,
  detectOperatorPrivateKeyPresence,
  evaluateExperimentalPermission,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
  openAttemptLedger,
  prepareLivePaymentPayload,
  validateJamboDemoResponse,
  verifySettlementLiveReadonly,
  type LiveExecutionGate,
  type ScopedExperimentalPermission,
} from "../payment/execution-prep/index.ts";
import {
  acceptedMatchesAdvertised,
  pinExactEip3009Offer,
} from "../payment/x402-buyer/index.ts";
import { APPROVED_SEPOLIA_TEST_USDC } from "../x402/challenge-types.ts";

const EVIDENCE = join(process.cwd(), "docs/day9/evidence/d93d");
const AUTHORIZED_FINGERPRINT =
  "af3512af8203671d8baa8cb7b80b7fb365ec69ac71c8fb20a2702b4ca5d63a22";
const CONSUMED_FINGERPRINT =
  "5d17feec459c4a037fff373122fdc5be14de55adcf0e97c409b3fa3ca5e7a5b0";
const AUTHORIZED_PAYER =
  "0xd388aB098ed3E84c0D808776440B48F685198498" as const;
const AUTHORIZED_PAYTO_WIRE =
  "0x2B7B74C4d8d3B4f6c6f5F01b0c2d9b0b2b2d8C3A" as const;
const AUTHORIZED_ENDPOINT =
  "https://jambo-worker-api.jamboapi.workers.dev/api/demo";

function approvalFingerprint(fields: Record<string, unknown>): string {
  return createHash("sha256")
    .update(JSON.stringify(fields), "utf8")
    .digest("hex");
}

function writeJson(name: string, value: unknown): void {
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, name), `${JSON.stringify(value, null, 2)}\n`);
}

function decodePaymentSignatureHeader(header: string): Record<string, unknown> {
  const pad = "=".repeat((4 - (header.length % 4)) % 4);
  return JSON.parse(
    Buffer.from(
      header.replace(/-/g, "+").replace(/_/g, "/") + pad,
      "base64",
    ).toString("utf8"),
  ) as Record<string, unknown>;
}

function closeAndDeactivate(input: {
  readonly permission: ScopedExperimentalPermission;
  readonly note: string;
}): {
  readonly gate: LiveExecutionGate;
  readonly permission: ScopedExperimentalPermission;
} {
  return {
    gate: {
      open: false,
      reason: input.note,
      optionBActive: false,
      realSigningAuthorized: false,
      livePaymentAuthorized: false,
    },
    permission: deactivateExperimentalPermission(input.permission),
  };
}

async function freshUnpaid(): Promise<{
  probed: boolean;
  httpStatus: number | null;
  envelope: Record<string, unknown> | null;
  note: string;
}> {
  try {
    const res = await fetch(AUTHORIZED_ENDPOINT, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
      redirect: "manual",
    });
    writeFileSync(
      join(EVIDENCE, "d93d-stage2-unpaid.headers.txt"),
      [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n") + "\n",
    );
    writeFileSync(
      join(EVIDENCE, "d93d-stage2-unpaid.body.bin"),
      Buffer.from(await res.arrayBuffer()),
    );
    const pr =
      res.headers.get("PAYMENT-REQUIRED") ??
      res.headers.get("payment-required");
    if (!pr) {
      return {
        probed: true,
        httpStatus: res.status,
        envelope: null,
        note: "no PAYMENT-REQUIRED",
      };
    }
    const pad = "=".repeat((4 - (pr.length % 4)) % 4);
    const envelope = JSON.parse(
      Buffer.from(pr.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64").toString(
        "utf8",
      ),
    ) as Record<string, unknown>;
    writeJson("d93d-stage2-unpaid.payment-required.decoded.json", envelope);
    return {
      probed: true,
      httpStatus: res.status,
      envelope,
      note: "fresh unpaid saved",
    };
  } catch (err) {
    return {
      probed: false,
      httpStatus: null,
      envelope: null,
      note: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main(): Promise<void> {
  mkdirSync(EVIDENCE, { recursive: true });
  let permission = createInactiveJamboExperimentalPermission();

  // Refuse any attempt to authorize the consumed fingerprint.
  if (
    (AUTHORIZED_FINGERPRINT as string) === (CONSUMED_FINGERPRINT as string)
  ) {
    throw new Error("authorized fingerprint must not equal consumed fingerprint");
  }

  const prior = {
    consumedFingerprint: CONSUMED_FINGERPRINT,
    newFingerprint: AUTHORIZED_FINGERPRINT,
    reuseConsumedForbidden: true,
    priorOutcomePath: "docs/day9/evidence/d93b/d93b-stage2-outcome.json",
    priorClassification: "PAYMENT_REJECTED_NO_SETTLEMENT",
    reconciledBeforeSign: true,
  };
  writeJson("d93d-stage2-prior-auth-reconciliation.json", prior);

  const payerEnv =
    process.env.AGENTHIRE_PUBLIC_PAYER_ADDRESS?.trim() || AUTHORIZED_PAYER;
  if (!isAddress(payerEnv)) {
    writeJson("d93d-stage2-outcome.json", {
      status: "STOPPED_AUTH_MISMATCH",
      reason: "invalid payer",
    });
    process.exitCode = 2;
    return;
  }
  const payer = getAddress(payerEnv) as `0x${string}`;
  if (!isAddressEqual(payer, getAddress(AUTHORIZED_PAYER))) {
    writeJson("d93d-stage2-outcome.json", {
      status: "STOPPED_AUTH_MISMATCH",
      reason: "payer ≠ authorized payer",
      payer,
    });
    process.exitCode = 2;
    return;
  }

  const client = createReadOnlyClient(BASE_SEPOLIA_CHAIN_ID);
  const chainId = await client.getChainId();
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

  const probe = await freshUnpaid();
  if (!probe.probed || !probe.envelope) {
    writeJson("d93d-stage2-outcome.json", {
      status: "STOPPED_REVALIDATION",
      reason: "unpaid probe failed",
      probe,
    });
    process.exitCode = 2;
    return;
  }
  const offer = (probe.envelope.accepts as Record<string, unknown>[])[0]!;
  const scope = compareOfferToJamboScope(offer);
  const payToWire = String(offer.payTo);
  const assetWire = String(offer.asset);
  if (payToWire !== AUTHORIZED_PAYTO_WIRE) {
    writeJson("d93d-stage2-outcome.json", {
      status: "STOPPED_AUTH_MISMATCH",
      reason: "payTo wire ≠ authorized wire",
      payToWire,
      authorized: AUTHORIZED_PAYTO_WIRE,
    });
    process.exitCode = 2;
    return;
  }
  if (scope.materialChange) {
    writeJson("d93d-stage2-outcome.json", {
      status: "STOPPED_AUTH_MISMATCH",
      reason: "material offer change",
      scope,
    });
    process.exitCode = 2;
    return;
  }

  const recomputedFp = approvalFingerprint({
    payer,
    network: "eip155:84532",
    endpointUrl: AUTHORIZED_ENDPOINT,
    method: "GET",
    asset: assetWire,
    amountAtomic: "1000",
    payTo: payToWire,
    wirePayTo: payToWire,
    wireAsset: assetWire,
    maxSignedAttempts: 1,
    maxPaidRequests: 1,
    stage: "d9.3d-stage1",
    correction: "wire-casing-echo",
    priorConsumedFingerprint: CONSUMED_FINGERPRINT,
  });
  writeJson("d93d-stage2-revalidation.json", {
    chainId,
    chainIdOk: chainId === 84532,
    assessment,
    probe: { httpStatus: probe.httpStatus, note: probe.note },
    scope,
    payToWire,
    assetWire,
    recomputedFp,
    authorizedFp: AUTHORIZED_FINGERPRINT,
    fingerprintOk: recomputedFp === AUTHORIZED_FINGERPRINT,
    consumedFpRejected: CONSUMED_FINGERPRINT,
  });
  if (recomputedFp !== AUTHORIZED_FINGERPRINT) {
    writeJson("d93d-stage2-outcome.json", {
      status: "STOPPED_AUTH_MISMATCH",
      reason: "new fingerprint mismatch — need new human approval",
      recomputedFp,
      authorizedFp: AUTHORIZED_FINGERPRINT,
    });
    process.exitCode = 2;
    return;
  }
  if (chainId !== 84532) {
    writeJson("d93d-stage2-outcome.json", {
      status: "STOPPED_REVALIDATION",
      reason: "chainId ≠ 84532",
    });
    process.exitCode = 2;
    return;
  }
  const usdcOk =
    assessment.status === "DESIGNATED_PUBLIC" &&
    assessment.usdcAtomic != null &&
    BigInt(assessment.usdcAtomic) >= 1000n;
  if (!usdcOk) {
    writeJson("d93d-stage2-outcome.json", {
      status: "STOPPED_REVALIDATION",
      reason: "insufficient USDC",
      assessment,
    });
    process.exitCode = 2;
    return;
  }

  const presence = detectOperatorPrivateKeyPresence();
  writeJson("d93d-stage2-signer-presence.json", presence);
  if (!presence.present) {
    const handoff = awaitingOperatorHandoffInstructions({
      payer,
      approvalFingerprint: AUTHORIZED_FINGERPRINT,
    });
    const closed = closeAndDeactivate({
      permission,
      note: "D9.3-D Stage 2 paused: AWAITING_OPERATOR",
    });
    const instructions = [
      ...handoff.instructions.filter(
        (line) => !line.includes("pnpm demo:jambo:live-execute"),
      ),
      "From worktree /Users/longfeiwang/Desktop/agentHire-demo-mvp on demo/mvp:",
      "  pnpm demo:jambo:d93d-live-execute",
      `Use NEW fingerprint only: ${AUTHORIZED_FINGERPRINT}`,
      `Do NOT reuse consumed fingerprint: ${CONSUMED_FINGERPRINT}`,
    ];
    writeJson("d93d-stage2-outcome.json", {
      status: "AWAITING_OPERATOR",
      fingerprintOk: true,
      priorAuthReconciled: true,
      consumedFingerprint: CONSUMED_FINGERPRINT,
      newFingerprint: AUTHORIZED_FINGERPRINT,
      revalidation: "PASS",
      gate: closed.gate,
      experimentalActive: closed.permission.active,
      instructions,
      safety: {
        signedAttempts: 0,
        paidRequests: 0,
        privateKeyLogged: false,
        replayOfConsumedFingerprint: false,
      },
    });
    console.log(
      JSON.stringify(
        {
          status: "AWAITING_OPERATOR",
          revalidation: "PASS",
          fingerprintOk: true,
          newFingerprint: AUTHORIZED_FINGERPRINT,
          consumedFingerprint: CONSUMED_FINGERPRINT,
          instructions,
        },
        null,
        2,
      ),
    );
    return;
  }

  let backend;
  try {
    backend = createOperatorSignerBackendFromEnv({ expectedAddress: payer });
  } catch (err) {
    const closed = closeAndDeactivate({
      permission,
      note: "operator signer bootstrap failed",
    });
    writeJson("d93d-stage2-outcome.json", {
      status: "STOPPED_SIGNER",
      reason: err instanceof Error ? err.message : String(err),
      gate: closed.gate,
    });
    process.exitCode = 2;
    return;
  }

  permission = createActiveJamboExperimentalPermission({
    humanApprovalRef: "D9.3-D-Stage2-human-auth",
    approvalFingerprint: AUTHORIZED_FINGERPRINT,
  });
  writeJson("d93d-stage2-experimental.json", {
    active: permission.active,
    decision: evaluateExperimentalPermission(permission),
  });

  const openGate: LiveExecutionGate = {
    open: true,
    reason: "D9.3-D Stage 2 human-authorized corrected one-shot",
    optionBActive: true,
    realSigningAuthorized: true,
    livePaymentAuthorized: true,
  };

  const pinned = pinExactEip3009Offer({
    offer: offer as never,
    resourceUrl: AUTHORIZED_ENDPOINT,
  });
  if (pinned.amount !== "1000" || pinned.wirePayTo !== AUTHORIZED_PAYTO_WIRE) {
    const closed = closeAndDeactivate({
      permission,
      note: "pin mismatch vs authorization",
    });
    writeJson("d93d-stage2-outcome.json", {
      status: "STOPPED_AUTH_MISMATCH",
      reason: "pinned amount/wirePayTo mismatch",
      gate: closed.gate,
    });
    process.exitCode = 2;
    return;
  }

  const ledgerPath = join(EVIDENCE, "d93d-stage2-attempt-ledger.json");
  if (existsSync(ledgerPath)) {
    const priorLedger = JSON.parse(readFileSync(ledgerPath, "utf8")) as {
      records?: unknown[];
    };
    if (Array.isArray(priorLedger.records) && priorLedger.records.length > 0) {
      const closed = closeAndDeactivate({
        permission,
        note: "prior d93d stage2 ledger present — NO_RETRY",
      });
      writeJson("d93d-stage2-outcome.json", {
        status: "STOPPED_NO_RETRY",
        reason: "d93d stage2 ledger already has records",
        gate: closed.gate,
      });
      process.exitCode = 2;
      return;
    }
  }

  const ledger = openAttemptLedger(ledgerPath);
  let record;
  try {
    record = ledger.reserve({
      attemptId: "d93d-stage2-attempt-1",
      approvalFingerprint: AUTHORIZED_FINGERPRINT,
      providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
      method: "GET",
      endpointUrl: AUTHORIZED_ENDPOINT,
      network: "eip155:84532",
      asset: assetWire,
      amountAtomic: "1000",
      payTo: AUTHORIZED_PAYTO_WIRE,
      notes: [
        "D9.3-D Stage 2 corrected one-shot",
        `priorConsumed=${CONSUMED_FINGERPRINT}`,
      ],
    });
  } catch (err) {
    const closed = closeAndDeactivate({
      permission,
      note: "attempt reservation failed",
    });
    writeJson("d93d-stage2-outcome.json", {
      status: "STOPPED_RESERVE",
      reason: err instanceof Error ? err.message : String(err),
      gate: closed.gate,
    });
    process.exitCode = 2;
    return;
  }
  writeJson("d93d-stage2-attempt-reserved.json", record);

  const adapter = createOperatorControlledSignerAdapter({
    pinned,
    backend,
    gate: openGate,
  });

  let prepared;
  try {
    prepared = await prepareLivePaymentPayload({
      envelope: probe.envelope as never,
      pinnedOffer: pinned,
      adapter,
      expectedPayer: payer,
      gate: openGate,
      experimental: permission,
    });
  } catch (err) {
    try {
      ledger.fail(record.attemptId, "sign/prepare failed");
    } catch {
      /* ignore */
    }
    const closed = closeAndDeactivate({
      permission,
      note: "sign/prepare failed",
    });
    writeJson("d93d-stage2-outcome.json", {
      status: "FAILED_SIGN",
      reason: err instanceof Error ? err.message : String(err),
      gate: closed.gate,
      signedAttempts: 0,
      paidRequests: 0,
    });
    process.exitCode = 1;
    return;
  }

  // Critical: match outgoing accepted vs advertised before submit.
  const decodedSig = decodePaymentSignatureHeader(prepared.paymentSignatureHeader);
  const accepted = decodedSig.accepted as Record<string, unknown>;
  const acceptedMatch = acceptedMatchesAdvertised({
    advertised: offer,
    accepted,
  });
  writeJson("d93d-stage2-accepted-preflight.json", {
    advertisedPayTo: payToWire,
    acceptedPayTo: accepted?.payTo ?? null,
    advertisedAsset: assetWire,
    acceptedAsset: accepted?.asset ?? null,
    acceptedMatchesAdvertised: acceptedMatch,
    wirePayToPinned: pinned.wirePayTo,
    paymentSignatureHeaderLength: prepared.paymentSignatureHeader.length,
    // do not persist full signature header
  });
  if (!acceptedMatch) {
    try {
      ledger.fail(record.attemptId, "accepted wire mismatch — blocked before submit");
    } catch {
      /* ignore */
    }
    const closed = closeAndDeactivate({
      permission,
      note: "accepted≠advertised — blocked before live submit",
    });
    writeJson("d93d-stage2-outcome.json", {
      status: "STOPPED_ACCEPTED_MISMATCH",
      reason: "outgoing accepted does not deep-equal advertised accepts[0]",
      gate: closed.gate,
      signedAttempts: 1,
      paidRequests: 0,
    });
    process.exitCode = 2;
    return;
  }

  writeJson("d93d-stage2-payment-prepared.json", {
    signerCalls: prepared.signerCalls,
    livePayment: prepared.livePayment,
    synthetic: prepared.synthetic,
    payerAddress: prepared.payerAddress,
    paymentSignatureHeaderPresent: true,
    paymentSignatureHeaderLength: prepared.paymentSignatureHeader.length,
    acceptedPayTo: accepted.payTo,
    acceptedAsset: accepted.asset,
  });

  const binding = {
    method: "GET" as const,
    url: AUTHORIZED_ENDPOINT,
    body: null,
    timeoutMs: 30_000,
    attemptId: record.attemptId,
    authorizationFingerprint: AUTHORIZED_FINGERPRINT,
    paymentHeaderName: "PAYMENT-SIGNATURE" as const,
  };
  const transport = createControlledPaidTransport({
    ledger,
    allowedBinding: binding,
    gate: openGate,
  });

  let paid;
  try {
    paid = await transport.submitLivePaid({
      record,
      binding,
      paymentSignatureHeader: prepared.paymentSignatureHeader,
    });
  } catch (err) {
    try {
      ledger.fail(record.attemptId, "live paid failed");
    } catch {
      /* ignore */
    }
    const closed = closeAndDeactivate({
      permission,
      note: "live paid failed",
    });
    writeJson("d93d-stage2-outcome.json", {
      status: "FAILED_PAID_REQUEST",
      reason: err instanceof Error ? err.message : String(err),
      gate: closed.gate,
      signedAttempts: 1,
      paidRequests: 0,
    });
    process.exitCode = 1;
    return;
  }

  writeJson("d93d-stage2-paid-response.json", {
    status: paid.status,
    headers: paid.headers,
    body: paid.body,
    networkIssued: paid.networkIssued,
    attemptId: paid.attemptId,
  });

  const jambo = validateJamboDemoResponse({
    httpStatus: paid.status,
    body: paid.body,
    contentType: paid.headers["content-type"] ?? paid.headers["Content-Type"],
  });
  writeJson("d93d-stage2-jambo-validation.json", jambo);

  const paymentResponse =
    paid.headers["PAYMENT-RESPONSE"] ??
    paid.headers["payment-response"] ??
    null;
  let txHash: `0x${string}` | null = null;
  let settleParse: unknown = null;
  if (paymentResponse) {
    try {
      const pad = "=".repeat((4 - (paymentResponse.length % 4)) % 4);
      const decoded = JSON.parse(
        Buffer.from(
          paymentResponse.replace(/-/g, "+").replace(/_/g, "/") + pad,
          "base64",
        ).toString("utf8"),
      );
      settleParse = decoded;
      const cand =
        decoded?.settle?.transaction ??
        decoded?.transaction ??
        decoded?.txHash ??
        null;
      if (typeof cand === "string" && /^0x[0-9a-fA-F]{64}$/.test(cand)) {
        txHash = cand as `0x${string}`;
      }
    } catch (err) {
      settleParse = {
        parseError: err instanceof Error ? err.message : String(err),
      };
    }
  }
  writeJson("d93d-stage2-payment-response-decode.json", {
    present: Boolean(paymentResponse),
    settleParse,
    txHash,
  });

  let settlement = null;
  if (txHash) {
    settlement = await verifySettlementLiveReadonly({
      client: {
        getChainId: () => client.getChainId(),
        getTransactionReceipt: (args) => client.getTransactionReceipt(args),
      },
      txHash,
      expected: {
        network: "eip155:84532",
        asset: pinned.asset,
        payTo: getAddress(AUTHORIZED_PAYTO_WIRE) as `0x${string}`,
        amountAtomic: "1000",
        payer,
        attemptId: record.attemptId,
      },
    });
    writeJson("d93d-stage2-settlement.json", settlement);
  } else {
    writeJson("d93d-stage2-settlement.json", {
      verified: false,
      settlementClaimedByAgentHire: false,
      reasons: ["no txHash available from PAYMENT-RESPONSE"],
      attemptId: record.attemptId,
    });
  }

  const success =
    paid.status === 200 && jambo.ok && settlement?.verified === true;
  try {
    if (success) {
      ledger.complete(record.attemptId, "d93d stage2 success");
    } else {
      ledger.fail(
        record.attemptId,
        `d93d incomplete status=${paid.status} jambo=${jambo.ok} settle=${settlement?.verified ?? false}`,
      );
    }
  } catch {
    /* ignore */
  }

  const closed = closeAndDeactivate({
    permission,
    note: "D9.3-D Stage 2 one-shot complete — gate closed / permission deactivated",
  });

  let classification = "COMPLETED_WITH_ISSUES";
  if (success) classification = "VERIFIED_EXTERNAL_HIRE";
  else if (settlement?.verified && !jambo.ok) {
    classification = "SETTLEMENT_VERIFIED_SERVICE_UNVERIFIED";
  } else if (paid.status === 402) {
    classification = "PAYMENT_REJECTED_NO_SETTLEMENT";
  }

  const outcome = {
    status: success ? "SUCCESS" : "COMPLETED_WITH_ISSUES",
    classification,
    paidHttpStatus: paid.status,
    jamboOk: jambo.ok,
    settlementVerified: settlement?.verified ?? false,
    settlementClaimedByAgentHire: false,
    signedAttempts: 1,
    paidRequests: 1,
    gate: closed.gate,
    experimentalActive: closed.permission.active,
    approvalFingerprint: AUTHORIZED_FINGERPRINT,
    consumedFingerprintNotUsed: CONSUMED_FINGERPRINT,
    payer,
    payToWire: AUTHORIZED_PAYTO_WIRE,
    endpoint: AUTHORIZED_ENDPOINT,
    acceptedMatchedAdvertisedBeforeSubmit: true,
  };
  writeJson("d93d-stage2-outcome.json", outcome);
  console.log(JSON.stringify(outcome, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
