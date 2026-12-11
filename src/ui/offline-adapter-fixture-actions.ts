/**
 * D17.2-C — Offline labelled fixture preview for QI / SYS84 / AgentKoin.
 * No provider I/O, no signing, no payment.
 */

"use server";

import {
  AGENTKOIN_NOTARIZE_ADAPTER_ID,
  buildOfflineAgentKoinNotarizeFixtureResponse,
  validateAgentKoinNotarizeInput,
} from "../adapters/agentkoin-notarize.ts";
import {
  QUICKINTEL_SCAN_ADAPTER_ID,
  buildOfflineQuickIntelScanFixtureResponse,
  validateQuickIntelScanInput,
} from "../adapters/quickintel-token-scan.ts";
import {
  SYS84_SIGNAL_ADAPTER_ID,
  buildOfflineSys84TradeSignalFixtureResponse,
  validateSys84TradeSignalInput,
} from "../adapters/sys84-trade-signal.ts";
import { dispatchServiceResponse } from "../payment/execution-prep/service-response-dispatch.ts";

export type OfflineAdapterFixtureResult = {
  readonly ok: true;
  readonly adapterId: string;
  readonly fixtureLabel: string;
  readonly meaning: string;
  readonly details: unknown;
  readonly paymentReady: false;
  readonly liveGateOpen: false;
};

export type OfflineAdapterFixtureFailure = {
  readonly ok: false;
  readonly error: string;
};

export async function actionLoadOfflineAdapterFixture(payload: {
  readonly pathKind: string;
  readonly structuredInputs: Record<string, unknown> | null;
}): Promise<OfflineAdapterFixtureResult | OfflineAdapterFixtureFailure> {
  const inputs = payload.structuredInputs ?? {};
  if (payload.pathKind === "quickintel-draft") {
    const validated = validateQuickIntelScanInput(inputs);
    if (!validated.ok) {
      return { ok: false, error: validated.message };
    }
    const body = buildOfflineQuickIntelScanFixtureResponse(validated.value);
    const outcome = dispatchServiceResponse({
      adapterId: QUICKINTEL_SCAN_ADAPTER_ID,
      httpStatus: 200,
      body,
    });
    return {
      ok: true,
      adapterId: QUICKINTEL_SCAN_ADAPTER_ID,
      fixtureLabel: body.fixtureLabel,
      meaning: outcome.meaning,
      details: "details" in outcome ? outcome.details : body,
      paymentReady: false,
      liveGateOpen: false,
    };
  }
  if (payload.pathKind === "sys84-draft") {
    const validated = validateSys84TradeSignalInput(inputs);
    if (!validated.ok) {
      return { ok: false, error: validated.message };
    }
    const body = buildOfflineSys84TradeSignalFixtureResponse(validated.value);
    const outcome = dispatchServiceResponse({
      adapterId: SYS84_SIGNAL_ADAPTER_ID,
      httpStatus: 200,
      body,
    });
    return {
      ok: true,
      adapterId: SYS84_SIGNAL_ADAPTER_ID,
      fixtureLabel: body.fixtureLabel,
      meaning: outcome.meaning,
      details: "details" in outcome ? outcome.details : body,
      paymentReady: false,
      liveGateOpen: false,
    };
  }
  if (payload.pathKind === "agentkoin-draft") {
    const validated = validateAgentKoinNotarizeInput(inputs);
    if (!validated.ok) {
      return { ok: false, error: validated.message };
    }
    const body = buildOfflineAgentKoinNotarizeFixtureResponse(validated.value);
    const outcome = dispatchServiceResponse({
      adapterId: AGENTKOIN_NOTARIZE_ADAPTER_ID,
      httpStatus: 200,
      body,
    });
    return {
      ok: true,
      adapterId: AGENTKOIN_NOTARIZE_ADAPTER_ID,
      fixtureLabel: body.fixtureLabel,
      meaning: outcome.meaning,
      details: "details" in outcome ? outcome.details : body,
      paymentReady: false,
      liveGateOpen: false,
    };
  }
  return { ok: false, error: `unsupported_pathKind=${payload.pathKind}` };
}
