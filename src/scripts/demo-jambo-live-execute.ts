/**
 * D9.3-B Stage 2 — First real external x402 payment (one-shot).
 *
 * HUMAN_AUTHORIZED_ONE_SHOT / BASE_SEPOLIA_ONLY / MAX_ONE_SIGNED_ATTEMPT /
 * MAX_ONE_PAID_REQUEST / NO_RETRY / NO_PUSH.
 *
 * Never prints private keys. If operator key missing → AWAITING_OPERATOR.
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
  bindingKeyFor,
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
import { pinExactEip3009Offer } from "../payment/x402-buyer/index.ts";
import { APPROVED_SEPOLIA_TEST_USDC } from "../x402/challenge-types.ts";

const EVIDENCE = join(process.cwd(), "docs/day9/evidence/d93b");
const AUTHORIZED_FINGERPRINT =
  "5d17feec459c4a037fff373122fdc5be14de55adcf0e97c409b3fa3ca5e7a5b0";
const AUTHORIZED_PAYER =
  "0xd388aB098ed3E84c0D808776440B48F685198498" as const;
const AUTHORIZED_PAYTO =
  "0x2B7B74C4d8d3B4F6c6f5F01b0c2d9b0b2b2d8C3A" as const;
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

function closeAndDeactivate(input: {
  readonly permission: ScopedExperimentalPermission;
  readonly note: string;
}): {
  readonly gate: LiveExecutionGate;
  readonly permission: ScopedExperimentalPermission;
} {
  const gate: LiveExecutionGate = {
    open: false,
    reason: input.note,
    optionBActive: false,
    realSigningAuthorized: false,
    livePaymentAuthorized: false,
  };
  return {
    gate,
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
      join(EVIDENCE, "d93b-stage2-unpaid.headers.txt"),
      [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n") + "\n",
    );
    const bodyBuf = Buffer.from(await res.arrayBuffer());
    writeFileSync(join(EVIDENCE, "d93b-stage2-unpaid.body.bin"), bodyBuf);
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
    const json = Buffer.from(
      pr.replace(/-/g, "+").replace(/_/g, "/") + pad,
      "base64",
    ).toString("utf8");
    const envelope = JSON.parse(json) as Record<string, unknown>;
    writeJson("d93b-stage2-unpaid.payment-required.decoded.json", envelope);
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
  // Start inactive; activate only after revalidation + signer present.
  let permission: ScopedExperimentalPermission =
    createInactiveJamboExperimentalPermission();

  const payerEnv =
    process.env.AGENTHIRE_PUBLIC_PAYER_ADDRESS?.trim() || AUTHORIZED_PAYER;
  if (!isAddress(payerEnv)) {
    writeJson("d93b-stage2-outcome.json", {
      status: "STOPPED_AUTH_MISMATCH",
      reason: "invalid payer env",
    });
    process.exitCode = 2;
    return;
  }
  const payer = getAddress(payerEnv) as `0x${string}`;
  if (!isAddressEqual(payer, getAddress(AUTHORIZED_PAYER))) {
    writeJson("d93b-stage2-outcome.json", {
      status: "STOPPED_AUTH_MISMATCH",
      reason: "payer ≠ authorized payer",
      payer,
    });
    process.exitCode = 2;
    return;
  }

  // --- Step 1: fail-closed revalidation ---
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
    writeJson("d93b-stage2-outcome.json", {
      status: "STOPPED_REVALIDATION",
      reason: "unpaid probe failed",
      probe,
    });
    process.exitCode = 2;
    return;
  }
  const offer = (probe.envelope.accepts as Record<string, unknown>[])[0]!;
  const scope = compareOfferToJamboScope(offer);
  const payTo = getAddress(String(offer.payTo));
  if (!isAddressEqual(payTo, getAddress(AUTHORIZED_PAYTO))) {
    writeJson("d93b-stage2-outcome.json", {
      status: "STOPPED_AUTH_MISMATCH",
      reason: "payTo ≠ authorized payTo",
      payTo,
      authorized: AUTHORIZED_PAYTO,
    });
    process.exitCode = 2;
    return;
  }
  if (scope.materialChange) {
    writeJson("d93b-stage2-outcome.json", {
      status: "STOPPED_AUTH_MISMATCH",
      reason: "material offer change vs scope",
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
    asset: JAMBO_SEPOLIA_SMOKE_SCOPE.asset,
    amountAtomic: "1000",
    payTo,
    maxSignedAttempts: 1,
    maxPaidRequests: 1,
    stage: "d9.3b-stage1",
  });
  const fingerprintOk = recomputedFp === AUTHORIZED_FINGERPRINT;
  writeJson("d93b-stage2-revalidation.json", {
    chainId,
    chainIdOk: chainId === 84532,
    assessment,
    probe: { httpStatus: probe.httpStatus, note: probe.note },
    scope,
    payTo,
    recomputedFp,
    authorizedFp: AUTHORIZED_FINGERPRINT,
    fingerprintOk,
  });
  if (!fingerprintOk) {
    writeJson("d93b-stage2-outcome.json", {
      status: "STOPPED_AUTH_MISMATCH",
      reason: "approval fingerprint mismatch — need new human approval",
      recomputedFp,
      authorizedFp: AUTHORIZED_FINGERPRINT,
    });
    process.exitCode = 2;
    return;
  }
  if (chainId !== 84532) {
    writeJson("d93b-stage2-outcome.json", {
      status: "STOPPED_REVALIDATION",
      reason: "chainId ≠ 84532",
      chainId,
    });
    process.exitCode = 2;
    return;
  }
  const usdcOk =
    assessment.status === "DESIGNATED_PUBLIC" &&
    assessment.usdcAtomic != null &&
    BigInt(assessment.usdcAtomic) >= 1000n;
  if (!usdcOk) {
    writeJson("d93b-stage2-outcome.json", {
      status: "STOPPED_REVALIDATION",
      reason: "insufficient USDC",
      assessment,
    });
    process.exitCode = 2;
    return;
  }

  // --- Step 2: operator signer ---
  const presence = detectOperatorPrivateKeyPresence();
  writeJson("d93b-stage2-signer-presence.json", presence);
  if (!presence.present) {
    const handoff = awaitingOperatorHandoffInstructions({
      payer,
      approvalFingerprint: AUTHORIZED_FINGERPRINT,
    });
    const closed = closeAndDeactivate({
      permission,
      note: "Stage 2 paused: AWAITING_OPERATOR (no private key loaded)",
    });
    writeJson("d93b-stage2-outcome.json", {
      status: handoff.status,
      fingerprintOk: true,
      revalidation: "PASS",
      gate: closed.gate,
      experimentalActive: closed.permission.active,
      instructions: handoff.instructions,
      safety: {
        signedAttempts: 0,
        paidRequests: 0,
        privateKeyLogged: false,
        privateKeyPersisted: false,
      },
    });
    console.log(
      JSON.stringify(
        {
          status: handoff.status,
          revalidation: "PASS",
          fingerprintOk: true,
          instructions: handoff.instructions,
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
      note: "Stage 2 stopped: operator signer bootstrap failed",
    });
    writeJson("d93b-stage2-outcome.json", {
      status: "STOPPED_SIGNER",
      reason: err instanceof Error ? err.message : String(err),
      gate: closed.gate,
    });
    process.exitCode = 2;
    return;
  }

  // --- Steps 3–9: activate, reserve, sign once, pay once, verify, close ---
  permission = createActiveJamboExperimentalPermission({
    humanApprovalRef: "D9.3-B-Stage2-human-auth",
    approvalFingerprint: AUTHORIZED_FINGERPRINT,
  });
  const experimentalDecision = evaluateExperimentalPermission(permission);
  writeJson("d93b-stage2-experimental.json", {
    active: permission.active,
    decision: experimentalDecision,
  });

  const openGate: LiveExecutionGate = {
    open: true,
    reason: "D9.3-B Stage 2 human-authorized one-shot",
    optionBActive: true,
    realSigningAuthorized: true,
    livePaymentAuthorized: true,
  };

  const envelope = probe.envelope as never;
  const pinned = pinExactEip3009Offer({
    offer: offer as never,
    resourceUrl: AUTHORIZED_ENDPOINT,
  });
  if (pinned.amount !== "1000") {
    const closed = closeAndDeactivate({
      permission,
      note: "amount ≠ 1000",
    });
    writeJson("d93b-stage2-outcome.json", {
      status: "STOPPED_AUTH_MISMATCH",
      reason: "pinned amount ≠ 1000",
      gate: closed.gate,
    });
    process.exitCode = 2;
    return;
  }

  const ledgerPath = join(EVIDENCE, "d93b-stage2-attempt-ledger.json");
  if (existsSync(ledgerPath)) {
    // Fail closed if a prior Stage 2 ledger already exists with any record.
    const prior = JSON.parse(readFileSync(ledgerPath, "utf8")) as {
      records?: unknown[];
    };
    if (Array.isArray(prior.records) && prior.records.length > 0) {
      const closed = closeAndDeactivate({
        permission,
        note: "prior attempt ledger present — NO_RETRY",
      });
      writeJson("d93b-stage2-outcome.json", {
        status: "STOPPED_NO_RETRY",
        reason: "attempt ledger already has records",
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
      attemptId: "d93b-stage2-attempt-1",
      approvalFingerprint: AUTHORIZED_FINGERPRINT,
      providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
      method: "GET",
      endpointUrl: AUTHORIZED_ENDPOINT,
      network: "eip155:84532",
      asset: JAMBO_SEPOLIA_SMOKE_SCOPE.asset,
      amountAtomic: "1000",
      payTo: AUTHORIZED_PAYTO,
      notes: ["D9.3-B Stage 2 one-shot"],
    });
  } catch (err) {
    const closed = closeAndDeactivate({
      permission,
      note: "attempt reservation failed",
    });
    writeJson("d93b-stage2-outcome.json", {
      status: "STOPPED_RESERVE",
      reason: err instanceof Error ? err.message : String(err),
      gate: closed.gate,
      bindingKey: bindingKeyFor({
        approvalFingerprint: AUTHORIZED_FINGERPRINT,
        providerKey: JAMBO_SEPOLIA_SMOKE_SCOPE.providerKey,
        method: "GET",
        endpointUrl: AUTHORIZED_ENDPOINT,
        network: "eip155:84532",
        asset: JAMBO_SEPOLIA_SMOKE_SCOPE.asset,
        amountAtomic: "1000",
        payTo: AUTHORIZED_PAYTO,
      }),
    });
    process.exitCode = 2;
    return;
  }
  writeJson("d93b-stage2-attempt-reserved.json", record);

  const adapter = createOperatorControlledSignerAdapter({
    pinned,
    backend,
    gate: openGate,
  });

  let prepared;
  try {
    prepared = await prepareLivePaymentPayload({
      envelope,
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
      note: "sign/prepare failed — gate closed",
    });
    writeJson("d93b-stage2-outcome.json", {
      status: "FAILED_SIGN",
      reason: err instanceof Error ? err.message : String(err),
      gate: closed.gate,
      experimentalActive: closed.permission.active,
      signedAttempts: 0,
      paidRequests: 0,
    });
    process.exitCode = 1;
    return;
  }
  writeJson("d93b-stage2-payment-prepared.json", {
    signerCalls: prepared.signerCalls,
    livePayment: prepared.livePayment,
    synthetic: prepared.synthetic,
    payerAddress: prepared.payerAddress,
    // intentionally omit paymentSignatureHeader body from durable summary? keep for evidence but not log to console
    paymentSignatureHeaderPresent: true,
    paymentSignatureHeaderLength: prepared.paymentSignatureHeader.length,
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
      note: "live paid failed — gate closed",
    });
    writeJson("d93b-stage2-outcome.json", {
      status: "FAILED_PAID_REQUEST",
      reason: err instanceof Error ? err.message : String(err),
      gate: closed.gate,
      experimentalActive: closed.permission.active,
      signedAttempts: 1,
      paidRequests: 0,
    });
    process.exitCode = 1;
    return;
  }

  writeJson("d93b-stage2-paid-response.json", {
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
  writeJson("d93b-stage2-jambo-validation.json", jambo);

  // Settlement: prefer PAYMENT-RESPONSE tx if present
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
  writeJson("d93b-stage2-payment-response-decode.json", {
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
        asset: JAMBO_SEPOLIA_SMOKE_SCOPE.asset,
        payTo: AUTHORIZED_PAYTO,
        amountAtomic: "1000",
        payer,
        attemptId: record.attemptId,
      },
    });
    writeJson("d93b-stage2-settlement.json", settlement);
  } else {
    writeJson("d93b-stage2-settlement.json", {
      verified: false,
      settlementClaimedByAgentHire: false,
      reasons: ["no txHash available from PAYMENT-RESPONSE"],
      attemptId: record.attemptId,
    });
  }

  const success =
    paid.status === 200 &&
    jambo.ok &&
    settlement?.verified === true;

  try {
    if (success) {
      ledger.complete(record.attemptId, "stage2 success");
    } else {
      ledger.fail(
        record.attemptId,
        `stage2 incomplete status=${paid.status} jambo=${jambo.ok} settle=${settlement?.verified ?? false}`,
      );
    }
  } catch {
    /* ignore */
  }

  const closed = closeAndDeactivate({
    permission,
    note: "Stage 2 one-shot complete — gate closed / permission deactivated",
  });

  const outcome = {
    status: success ? "SUCCESS" : "COMPLETED_WITH_ISSUES",
    paidHttpStatus: paid.status,
    jamboOk: jambo.ok,
    settlementVerified: settlement?.verified ?? false,
    settlementClaimedByAgentHire: false,
    signedAttempts: 1,
    paidRequests: 1,
    gate: closed.gate,
    experimentalActive: closed.permission.active,
    approvalFingerprint: AUTHORIZED_FINGERPRINT,
    payer,
    payTo: AUTHORIZED_PAYTO,
    endpoint: AUTHORIZED_ENDPOINT,
  };
  writeJson("d93b-stage2-outcome.json", outcome);
  console.log(JSON.stringify(outcome, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
