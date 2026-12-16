"use server";

/**
 * Browser actions for QuickNode manual wallet payment.
 * Live submission only when AGENTHIRE_MVP_PAID_X402=YES.
 * The client cannot choose the endpoint, asset, recipient, or amount.
 */

import { getAddress } from "viem";
import type { TypedDataSignRequest } from "../payment/execution-prep/guarded-signer-adapter.ts";
import {
  completeQuickNodeWalletPayment,
  defaultQuickNodeManualDir,
  prepareQuickNodeWalletPayment,
  previewQuickNodeManualTerms,
  type QuickNodeManualTerms,
} from "../payment/manual/quicknode-wallet-payment.ts";

function paidEnabled(): boolean {
  return process.env.AGENTHIRE_MVP_PAID_X402?.trim() === "YES";
}

function asPayer(value: string): `0x${string}` {
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) {
    throw new Error("invalid_payer");
  }
  return getAddress(value) as `0x${string}`;
}

function jsonSafeTypedData(typedData: TypedDataSignRequest): TypedDataSignRequest {
  return JSON.parse(
    JSON.stringify(typedData, (_key, value) =>
      typeof value === "bigint" ? value.toString() : value,
    ),
  ) as TypedDataSignRequest;
}

export async function actionPreviewQuickNodeManualTerms(payload: {
  readonly method: string;
}): Promise<
  | { readonly ok: true; readonly terms: QuickNodeManualTerms }
  | { readonly ok: false; readonly error: string }
> {
  try {
    const terms = await previewQuickNodeManualTerms({
      method: payload.method,
      submitLive: paidEnabled(),
    });
    return { ok: true, terms };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "quote_unavailable",
    };
  }
}

export async function actionPrepareQuickNodeWalletPayment(payload: {
  readonly hireId: string;
  readonly payer: string;
  readonly method: string;
}): Promise<
  | {
      readonly ok: true;
      readonly terms: QuickNodeManualTerms;
      readonly sessionId: string;
      readonly typedData: TypedDataSignRequest;
    }
  | { readonly ok: false; readonly error: string }
> {
  try {
    const prepared = await prepareQuickNodeWalletPayment({
      hireId: payload.hireId,
      payer: asPayer(payload.payer),
      method: payload.method,
      ledgerDir: defaultQuickNodeManualDir(),
      submitLive: paidEnabled(),
    });
    return {
      ok: true,
      terms: prepared.terms,
      sessionId: prepared.sessionId,
      typedData: jsonSafeTypedData(prepared.typedData),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "payment_unavailable",
    };
  }
}

export async function actionCompleteQuickNodeWalletPayment(payload: {
  readonly hireId: string;
  readonly sessionId: string;
  readonly payer: string;
  readonly signature: `0x${string}`;
}): Promise<
  | {
      readonly ok: true;
      readonly submitted: true;
      readonly paid: boolean;
      readonly uncertain: boolean;
      readonly httpStatus: number | null;
      readonly displayLabel: string | null;
    }
  | { readonly ok: false; readonly error: string }
> {
  try {
    if (!/^0x[0-9a-fA-F]{130}$/.test(payload.signature)) {
      return { ok: false, error: "invalid_signature" };
    }
    const result = await completeQuickNodeWalletPayment({
      hireId: payload.hireId,
      sessionId: payload.sessionId,
      payer: asPayer(payload.payer),
      signature: payload.signature,
      ledgerDir: defaultQuickNodeManualDir(),
      submitLive: paidEnabled(),
    });
    return {
      ok: true,
      submitted: true,
      paid: result.paid,
      uncertain: result.uncertain,
      httpStatus: result.httpStatus,
      displayLabel: result.displayLabel,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "payment_unavailable",
    };
  }
}
