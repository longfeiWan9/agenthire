/**
 * D9.3-D Stage 1 — Corrected external payment preflight.
 *
 * READ_ONLY + MOCK_SIGNER only. Original auth CONSUMED — new fingerprint.
 * NO_REAL_SIGNING / NO_PRIVATE_KEYS / NO_LIVE_PAYMENT / NO_REPLAY /
 * NO_EXCEPTION_ACTIVATION / NO_PUSH.
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getAddress, isAddress } from "viem";
import { createReadOnlyClient } from "../config/rpc.ts";
import { BASE_SEPOLIA_CHAIN_ID } from "../config/chains.ts";
import {
  acceptedMatchesAdvertised,
  mergeGate,
  pinExactEip3009Offer,
  prepareMockPaymentPayload,
  toSdkPaymentRequirements,
} from "../payment/x402-buyer/index.ts";
import {
  assessPublicPayer,
  assertLiveExecutionClosed,
  CLOSED_LIVE_EXECUTION_GATE,
  compareOfferToJamboScope,
  createInactiveJamboExperimentalPermission,
  detectOperatorPrivateKeyPresence,
  evaluateExperimentalPermission,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
} from "../payment/execution-prep/index.ts";
import { APPROVED_SEPOLIA_TEST_USDC } from "../x402/challenge-types.ts";

const EVIDENCE = join(process.cwd(), "docs/day9/evidence/d93d");
const CONSUMED_FP =
  "5d17feec459c4a037fff373122fdc5be14de55adcf0e97c409b3fa3ca5e7a5b0";
const PUBLIC_PAYER =
  process.env.AGENTHIRE_PUBLIC_PAYER_ADDRESS?.trim() ||
  "0xd388aB098ed3E84c0D808776440B48F685198498";

export const NEW_PROPOSAL_LABEL =
  "NEW PROPOSAL / NOT AUTHORIZED / OPTION B INACTIVE / NO SIGNING / NO PAYMENT" as const;

function approvalFingerprint(fields: Record<string, unknown>): string {
  return createHash("sha256")
    .update(JSON.stringify(fields), "utf8")
    .digest("hex");
}

function writeJson(name: string, value: unknown): void {
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, name), `${JSON.stringify(value, null, 2)}\n`);
}

async function freshUnpaid(): Promise<{
  probed: boolean;
  httpStatus: number | null;
  envelope: Record<string, unknown> | null;
  note: string;
}> {
  try {
    const res = await fetch(JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
      redirect: "manual",
    });
    writeFileSync(
      join(EVIDENCE, "d93d-jambo-unpaid.headers.txt"),
      [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n") + "\n",
    );
    writeFileSync(
      join(EVIDENCE, "d93d-jambo-unpaid.body.bin"),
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
    const json = Buffer.from(
      pr.replace(/-/g, "+").replace(/_/g, "/") + pad,
      "base64",
    ).toString("utf8");
    const envelope = JSON.parse(json) as Record<string, unknown>;
    writeJson("d93d-jambo-unpaid.payment-required.decoded.json", envelope);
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
  assertLiveExecutionClosed(CLOSED_LIVE_EXECUTION_GATE);

  const signerPresence = detectOperatorPrivateKeyPresence();
  writeJson("d93d-signer-presence.json", {
    ...signerPresence,
    note: "D9.3-D Stage 1 must not load operator key",
    mustRemainAbsentOrUnused: true,
  });
  if (signerPresence.present) {
    // Presence is OK on operator machine, but Stage 1 must not use it.
    writeJson("d93d-signer-note.json", {
      warning:
        "OPERATOR KEY ENV PRESENT BUT UNUSED — Stage 1 is READ_ONLY/MOCK only",
    });
  }

  // --- Prior attempt reconciliation (read-only) ---
  const priorOutcomePath = join(
    process.cwd(),
    "docs/day9/evidence/d93b/d93b-stage2-outcome.json",
  );
  const priorLedgerPath = join(
    process.cwd(),
    "docs/day9/evidence/d93b/d93b-stage2-attempt-ledger.json",
  );
  const priorBalancesPath = join(
    process.cwd(),
    "docs/day9/evidence/d93b/d93b-stage2-post-attempt-balances.json",
  );
  const prior = {
    outcome: existsSync(priorOutcomePath)
      ? JSON.parse(readFileSync(priorOutcomePath, "utf8"))
      : null,
    ledger: existsSync(priorLedgerPath)
      ? JSON.parse(readFileSync(priorLedgerPath, "utf8"))
      : null,
    balances: existsSync(priorBalancesPath)
      ? JSON.parse(readFileSync(priorBalancesPath, "utf8"))
      : null,
    consumedFingerprint: CONSUMED_FP,
    reuseForbidden: true,
  };
  writeJson("d93d-prior-attempt-reconciliation.json", prior);

  if (!isAddress(PUBLIC_PAYER)) {
    throw new Error(`Invalid payer address: ${PUBLIC_PAYER}`);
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
  writeJson("d93d-payer-balance.json", {
    address: payer,
    chainId,
    chainIdOk: chainId === 84532,
    blockNumber: block.number?.toString() ?? null,
    blockHash: block.hash,
    blockTimestamp: block.timestamp
      ? new Date(Number(block.timestamp) * 1000).toISOString()
      : null,
    assessment,
    usdcSufficientFor1000:
      assessment.status === "DESIGNATED_PUBLIC" &&
      assessment.usdcAtomic != null &&
      BigInt(assessment.usdcAtomic) >= 1000n,
  });

  const probe = await freshUnpaid();
  if (!probe.probed || !probe.envelope) {
    writeJson("d93d-stage1-summary.json", {
      stop: "PROBE_FAILED",
      probe,
      label: NEW_PROPOSAL_LABEL,
    });
    process.exitCode = 2;
    return;
  }

  const offer = (probe.envelope.accepts as Record<string, unknown>[])[0]!;
  const scope = compareOfferToJamboScope(offer);
  const payToWire = String(offer.payTo);
  const assetWire = String(offer.asset);
  writeJson("d93d-offer-scope-compare.json", {
    probe: { httpStatus: probe.httpStatus, note: probe.note },
    scope,
    payToWire,
    assetWire,
  });
  if (scope.materialChange) {
    writeJson("d93d-stage1-summary.json", {
      stop: "MATERIAL_OFFER_CHANGE",
      scope,
      label: NEW_PROPOSAL_LABEL,
    });
    process.exitCode = 2;
    return;
  }

  // --- Offline corrected construction validation (MOCK only) ---
  const pinned = pinExactEip3009Offer({
    offer,
    resourceUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
  });
  const sdkReq = toSdkPaymentRequirements(pinned);
  const match = acceptedMatchesAdvertised({
    advertised: offer,
    accepted: sdkReq,
  });
  const prepared = await prepareMockPaymentPayload({
    envelope: probe.envelope as never,
    pinnedOffer: pinned,
    gate: mergeGate({ mockPathArmed: true, sdkInstalled: true }),
  });
  const hdr = prepared.paymentSignatureHeader;
  const pad = "=".repeat((4 - (hdr.length % 4)) % 4);
  const decoded = JSON.parse(
    Buffer.from(hdr.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64").toString(
      "utf8",
    ),
  );
  const offlineValidation = {
    wirePayTo: pinned.wirePayTo,
    wireAsset: pinned.wireAsset,
    checksumPayTo: pinned.payTo,
    checksumAsset: pinned.asset,
    wirePayToEqualsAdvertised: pinned.wirePayTo === payToWire,
    sdkAcceptedPayToEqualsAdvertised: sdkReq.payTo === payToWire,
    acceptedMatchesAdvertised: match,
    mockPayloadAcceptedPayTo: decoded.accepted?.payTo ?? null,
    mockPayloadMatchesAdvertised: acceptedMatchesAdvertised({
      advertised: offer,
      accepted: decoded.accepted,
    }),
    mockHeaderLength: hdr.length,
    livePayment: prepared.livePayment,
    synthetic: prepared.payload.synthetic,
    settlementEligible: prepared.settlementEligible,
  };
  writeJson("d93d-offline-wire-validation.json", offlineValidation);
  if (
    !offlineValidation.acceptedMatchesAdvertised ||
    !offlineValidation.mockPayloadMatchesAdvertised ||
    offlineValidation.livePayment !== false
  ) {
    writeJson("d93d-stage1-summary.json", {
      stop: "OFFLINE_WIRE_VALIDATION_FAILED",
      offlineValidation,
      label: NEW_PROPOSAL_LABEL,
    });
    process.exitCode = 2;
    return;
  }

  // New fingerprint — must not equal consumed Stage 2 fingerprint.
  const fpFields = {
    payer,
    network: "eip155:84532",
    endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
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
    priorConsumedFingerprint: CONSUMED_FP,
  };
  const newFp = approvalFingerprint(fpFields);
  if (newFp === CONSUMED_FP) {
    throw new Error("new fingerprint collided with consumed fingerprint");
  }

  const permission = createInactiveJamboExperimentalPermission();
  const experimental = evaluateExperimentalPermission(permission);

  const proposal = {
    version: "1.0",
    label: NEW_PROPOSAL_LABEL,
    authorized: false,
    signingAuthorized: false,
    livePaymentAuthorized: false,
    optionBActive: false,
    liveExecutionGateOpen: false,
    priorAuth: {
      fingerprint: CONSUMED_FP,
      status: "CONSUMED",
      classification: "PAYMENT_REJECTED_NO_SETTLEMENT",
      reuse: false,
    },
    approvalFingerprint: newFp,
    fingerprintInputs: fpFields,
    provider: {
      name: "Jambo",
      agentId: "368",
      registryAddress: JAMBO_SEPOLIA_SMOKE_SCOPE.registryAddress,
      method: "GET",
      endpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
      payToWire,
      assetWire,
      amountAtomic: "1000",
      network: "eip155:84532",
      scheme: "exact",
    },
    payer: {
      status: "DESIGNATED_PUBLIC",
      address: payer,
      assessment,
    },
    risks: {
      facilitator: "FACILITATOR_UNVERIFIED — not accepted by this proposal",
      recipient: "UNDOCUMENTED_PAYTO — not accepted by this proposal",
      agentJson: "STALE_vs_onchain_368",
      wireCasing: "corrected offline — accepted must echo challenge wire strings",
    },
    validityConstraints: {
      maxSignedAttempts: 1,
      maxPaidRequests: 1,
      singleAttempt: true,
      noReplayOfConsumedFingerprint: true,
    },
    offlineWireValidation: offlineValidation,
    experimentalPermission: permission,
    experimentalAllowed: experimental.allowed,
    gate: CLOSED_LIVE_EXECUTION_GATE,
  };
  writeJson("d93d-new-proposal.json", proposal);

  const summary = {
    stage: "D9.3-D Stage 1 Corrected Preflight",
    label: NEW_PROPOSAL_LABEL,
    authorized: false,
    optionBActive: false,
    liveExecutionGateOpen: false,
    consumedFingerprint: CONSUMED_FP,
    newApprovalFingerprint: newFp,
    fingerprintDistinctFromConsumed: newFp !== CONSUMED_FP,
    offlineWireValidationOk: true,
    scopeOk: scope.ok,
    probeHttpStatus: probe.httpStatus,
    payer,
    stop: "AWAITING_HUMAN_AUTHORIZATION",
    blockers: [
      "Human must authorize new proposal (facilitator + undocumented payTo risks separately)",
      "Human must open live gate only after new authorization",
      "Do not reuse consumed fingerprint 5d17feec…a5b0",
      "Stage 2 live execute not authorized in D9.3-D Stage 1",
    ],
  };
  writeJson("d93d-stage1-summary.json", summary);
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
