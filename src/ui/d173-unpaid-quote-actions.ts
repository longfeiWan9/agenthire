/**
 * D17.3 — Quick Intel hire-scoped unpaid quote (GET only).
 * Never signs, never pays, never opens the live gate.
 */

"use server";

import { createHash } from "node:crypto";
import { getAddress } from "viem";
import {
  QUICKINTEL_SCAN_ENDPOINT_URL,
  constructQuickIntelScanRequest,
  validateQuickIntelScanInput,
} from "../adapters/quickintel-token-scan.ts";
import { createQuickIntelMainnetExperimentScope } from "../payment/execution-prep/experiment-scope.ts";
import { selectCompatibleOfferForScope } from "../payment/execution-prep/select-compatible-offer.ts";
import type { PaymentRequiredEnvelope } from "../payment/x402-buyer/types.ts";
import { d173LivePrepForPathKind } from "../payment/execution-prep/d173-live-capable-prep.ts";

export type QuickIntelUnpaidQuoteResult =
  | {
      readonly ok: true;
      readonly source: "network" | "historical-evidence";
      readonly amountAtomic: string;
      readonly amountHuman: string;
      readonly payTo: string;
      readonly asset: string;
      readonly network: "eip155:8453";
      readonly method: "GET";
      readonly requestUrl: string;
      readonly quoteFresh: true;
      readonly paidExecutionAuthorized: false;
      readonly liveGateOpen: false;
      readonly honesty: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly paidExecutionAuthorized: false;
      readonly liveGateOpen: false;
    };

function envelopeFromBody(body: unknown): PaymentRequiredEnvelope {
  if (!body || typeof body !== "object") {
    throw new Error("Quick Intel unpaid body missing");
  }
  const rec = body as Record<string, unknown>;
  if (!Array.isArray(rec.accepts) || rec.accepts.length === 0) {
    throw new Error("Quick Intel unpaid body missing accepts[]");
  }
  return {
    x402Version: typeof rec.x402Version === "number" ? rec.x402Version : 2,
    error: typeof rec.error === "string" ? rec.error : "Payment required",
    resource:
      rec.resource && typeof rec.resource === "object"
        ? (rec.resource as PaymentRequiredEnvelope["resource"])
        : { url: QUICKINTEL_SCAN_ENDPOINT_URL },
    accepts: rec.accepts as PaymentRequiredEnvelope["accepts"],
    extensions:
      rec.extensions && typeof rec.extensions === "object"
        ? (rec.extensions as Record<string, unknown>)
        : undefined,
  };
}

/**
 * Browser-driven unpaid GET for a prepared Quick Intel hire.
 * Requires network unpaid policy OR falls back to reporting blocker.
 */
export async function actionAcquireQuickIntelUnpaidQuote(payload: {
  readonly pathKind: string;
  readonly structuredInputs: Record<string, unknown> | null;
  readonly allowNetwork?: boolean;
}): Promise<QuickIntelUnpaidQuoteResult> {
  const prep = d173LivePrepForPathKind(payload.pathKind);
  if (!prep || payload.pathKind !== "quickintel-draft") {
    return {
      ok: false,
      error: "Quick Intel unpaid quote only for quickintel-draft",
      paidExecutionAuthorized: false,
      liveGateOpen: false,
    };
  }
  const validated = validateQuickIntelScanInput(payload.structuredInputs ?? {});
  if (!validated.ok) {
    return {
      ok: false,
      error: validated.message,
      paidExecutionAuthorized: false,
      liveGateOpen: false,
    };
  }
  const constructed = constructQuickIntelScanRequest(validated.value);
  const allowNetwork =
    payload.allowNetwork === true ||
    process.env.AGENTHIRE_UNPAID_QUOTE_NETWORK === "1" ||
    process.env.AGENTHIRE_D173_ALLOW_QI_UNPAID_NETWORK === "1";

  if (!allowNetwork) {
    return {
      ok: false,
      error:
        "Network unpaid quote disabled (set AGENTHIRE_D173_ALLOW_QI_UNPAID_NETWORK=1 for gated unpaid GET). Paid Authorize remains closed.",
      paidExecutionAuthorized: false,
      liveGateOpen: false,
    };
  }

  const res = await fetch(constructed.requestUrl, {
    method: "GET",
    headers: { ...constructed.headers, Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
    redirect: "error",
  });
  const text = await res.text();
  if (res.status !== 402) {
    return {
      ok: false,
      error: `expected HTTP 402 unpaid challenge, got ${res.status}`,
      paidExecutionAuthorized: false,
      liveGateOpen: false,
    };
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: "Quick Intel unpaid response was not JSON",
      paidExecutionAuthorized: false,
      liveGateOpen: false,
    };
  }
  const envelope = envelopeFromBody(body);
  const scope = createQuickIntelMainnetExperimentScope({
    approvedQuery: {
      chain: validated.value.chain,
      address: validated.value.address,
    },
  });
  try {
    const selected = selectCompatibleOfferForScope({ envelope, scope });
    const amountAtomic = selected.pinned.amount;
    const amountHuman = `${(Number(amountAtomic) / 1_000_000).toFixed(3)} USDC`;
    createHash("sha256")
      .update(constructed.requestDigest)
      .update(amountAtomic)
      .digest("hex");
    return {
      ok: true,
      source: "network",
      amountAtomic,
      amountHuman,
      payTo: getAddress(selected.pinned.payTo),
      asset: getAddress(selected.pinned.asset),
      network: "eip155:8453",
      method: "GET",
      requestUrl: constructed.requestUrl,
      quoteFresh: true,
      paidExecutionAuthorized: false,
      liveGateOpen: false,
      honesty: prep.honesty,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      paidExecutionAuthorized: false,
      liveGateOpen: false,
    };
  }
}
