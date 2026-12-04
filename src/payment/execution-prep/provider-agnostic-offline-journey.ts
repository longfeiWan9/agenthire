/**
 * D13.4 Task I — Offline provider-agnostic payment journey proof.
 *
 * Isolated test signer + fixture transport. No real wallet. No public-network
 * payment authorization. Labels OFFLINE clearly.
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { PaymentRequiredEnvelope } from "../x402-buyer/types.ts";
import { openAttemptLedger } from "./attempt-ledger.ts";
import {
  createProcessLocalBrowserSigningSessionStore,
} from "./browser-signing-session.ts";
import {
  completeBrowserX402Signing,
  prepareBrowserX402Signing,
} from "./browser-x402-bridge.ts";
import { normalizeEip712TypedDataForVerify } from "./eip712-signature-verify.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "./execution-gate.ts";
import {
  createAgent402MainnetExperimentScope,
  createJamboSepoliaExperimentScope,
  createPgaMainnetExperimentScope,
  type ExperimentScope,
} from "./experiment-scope.ts";
import {
  markUnsignedConsumedDespiteError,
  reservePaidRequest,
  reserveSigningRequest,
  reserveUnsignedChallenge,
} from "./experiment-durable-limits.ts";
import { selectCompatibleOfferForScope } from "./select-compatible-offer.ts";
import {
  classifyLayeredExecution,
  dispatchServiceResponse,
} from "./service-response-dispatch.ts";
import {
  verifySettlementFixture,
  type SettlementFixture,
} from "./settlement-verifier.ts";
import { openDurableAuthConsumptionStore } from "./durable-auth-consumption.ts";

export const PROVIDER_AGNOSTIC_OFFLINE_MODE =
  "D134_OFFLINE_PROVIDER_AGNOSTIC_JOURNEY / NO_REAL_WALLET / NO_LIVE_PAYMENT" as const;

export type OfflineJourneyLabel = "agent402" | "pga" | "jambo";

export type OfflineJourneyResult = {
  readonly mode: typeof PROVIDER_AGNOSTIC_OFFLINE_MODE;
  readonly label: OfflineJourneyLabel;
  readonly offline: true;
  readonly steps: Record<string, unknown>;
  readonly ok: boolean;
  readonly layered: ReturnType<typeof classifyLayeredExecution>;
};

function fingerprint(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export async function runProviderAgnosticOfflineJourney(input: {
  readonly label: OfflineJourneyLabel;
  readonly envelope: PaymentRequiredEnvelope;
  readonly serviceBody: unknown;
  readonly paidHttpStatus?: number;
  readonly settlementFixture?: SettlementFixture | null;
}): Promise<OfflineJourneyResult> {
  const evidenceDir = mkdtempSync(join(tmpdir(), `d134-${input.label}-`));
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);

  let scope: ExperimentScope;
  if (input.label === "agent402") {
    scope = createAgent402MainnetExperimentScope({
      expectedPayer: account.address,
      approvedRequestBody: {
        data: { ping: "d134-offline" },
        schema: {
          type: "object",
          required: ["ping"],
          properties: { ping: { type: "string" } },
        },
      },
    });
  } else if (input.label === "pga") {
    scope = createPgaMainnetExperimentScope({
      expectedPayer: account.address,
      approvedQuery: { address: account.address },
    });
  } else {
    scope = createJamboSepoliaExperimentScope();
  }

  const steps: Record<string, unknown> = {
    offline: true,
    mode: PROVIDER_AGNOSTIC_OFFLINE_MODE,
    experimentId: scope.experimentId,
    chainId: scope.chainId,
  };

  // 1–4: agent/adapter/requirement/scope
  steps.scopeBound = {
    providerKey: scope.providerKey,
    adapterId: scope.adapterId,
    endpointUrl: scope.endpointUrl,
    method: scope.method,
    network: scope.network,
  };

  reserveUnsignedChallenge({ evidenceDir, scope });
  steps.unsignedReserved = true;

  let selection;
  try {
    selection = selectCompatibleOfferForScope({
      envelope: input.envelope,
      scope,
    });
  } catch (err) {
    markUnsignedConsumedDespiteError({
      evidenceDir,
      scope,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
  steps.selectedOffer = {
    index: selection.selectedIndex,
    amount: selection.pinned.amount,
    wirePayTo: selection.pinned.wirePayTo,
    wireAsset: selection.pinned.wireAsset,
    domain: {
      name: selection.pinned.extra.name,
      version: selection.pinned.extra.version,
    },
  };

  const approvalFingerprint = fingerprint(
    JSON.stringify({
      label: "D134-OFFLINE",
      experimentId: scope.experimentId,
      amount: selection.pinned.amount,
      wirePayTo: selection.pinned.wirePayTo,
      nonce: randomUUID(),
    }),
  );
  steps.approvalFingerprint = approvalFingerprint.slice(0, 16);

  const ledger = openAttemptLedger(
    join(evidenceDir, "attempt-ledger.json"),
  );
  const durableAuth = openDurableAuthConsumptionStore(
    join(evidenceDir, "durable-auth.json"),
  );
  const sessionStore = createProcessLocalBrowserSigningSessionStore();

  reserveSigningRequest({ evidenceDir, scope });
  steps.signingReserved = true;

  const prepared = await prepareBrowserX402Signing({
    envelope: input.envelope,
    pinnedOffer: selection.pinned,
    payer: account.address,
    approvalFingerprint,
    ledger,
    sessionStore,
    durableAuthStore: durableAuth,
    gate: CLOSED_LIVE_EXECUTION_GATE,
    liveExecution: false,
    experimentScope: scope,
  });
  steps.typedDataPrepared = true;
  steps.typedDataFingerprint = prepared.typedDataFingerprint.slice(0, 16);
  steps.sessionId = prepared.session.sessionId;
  steps.attemptId = prepared.attempt.attemptId;

  // Isolated disposable sign — non-spendable local account
  const signature = await account.signTypedData(
    normalizeEip712TypedDataForVerify(prepared.typedData),
  );
  steps.signedOffline = true;
  steps.signatureFingerprint = fingerprint(signature).slice(0, 16);

  reservePaidRequest({ evidenceDir, scope });
  steps.paidReserved = true;

  const completed = await completeBrowserX402Signing({
    sessionId: prepared.session.sessionId,
    signature,
    sessionStore,
    durableAuthStore: durableAuth,
    signatureVerification: "eip712-crypto",
  });
  steps.paymentHeaderEncoded = Boolean(completed.paymentSignatureHeader);
  steps.headerLength = completed.paymentSignatureHeader.length;
  steps.cryptoVerified = completed.cryptoVerified;

  const paidHttpStatus = input.paidHttpStatus ?? 200;
  const service = dispatchServiceResponse({
    adapterId: scope.adapterId,
    httpStatus: paidHttpStatus,
    body: input.serviceBody,
  });
  steps.service = service;

  let settlementVerified: boolean | null = null;
  if (input.settlementFixture) {
    const settlement = verifySettlementFixture(input.settlementFixture, {
      network: scope.network,
      asset: getAddress(scope.asset),
      payTo: getAddress(scope.payTo),
      amountAtomic: scope.maxAmountAtomic,
      payer: account.address,
      attemptId: prepared.attempt.attemptId,
    });
    settlementVerified = settlement.verified;
    steps.settlement = {
      verified: settlement.verified,
      reasons: settlement.reasons,
      source: settlement.source,
    };
  } else {
    steps.settlement = { verified: null, note: "fixture not supplied" };
  }

  const layered = classifyLayeredExecution({
    authorizationOk: true,
    paidHttpStatus,
    adapterId: scope.adapterId,
    serviceBody: input.serviceBody,
    settlementVerified,
    txHash: input.settlementFixture?.txHash ?? null,
    providerClaimedSettlement: false,
  });
  steps.layered = layered;

  const ok =
    steps.paymentHeaderEncoded === true &&
    (service.kind === "service_ok" ||
      service.kind === "service_business_negative") &&
    (settlementVerified === true || input.settlementFixture == null);

  return {
    mode: PROVIDER_AGNOSTIC_OFFLINE_MODE,
    label: input.label,
    offline: true,
    steps,
    ok,
    layered,
  };
}
