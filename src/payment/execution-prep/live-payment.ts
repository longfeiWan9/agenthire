/**
 * D9.3-B Stage 2 — One-shot live EIP-3009 payment payload prep.
 *
 * Uses @x402/core + @x402/evm ExactEvmScheme with an operator-controlled
 * guarded signer. Max one sign invocation per call. Never logs credentials.
 */

import { ExactEvmScheme } from "@x402/evm";
import { x402Client } from "@x402/core/client";
import { x402HTTPClient } from "@x402/core/http";
import { getAddress, isAddressEqual } from "viem";
import {
  assertAddressesEqual,
  assertSamePinnedOffer,
  createPinnedPaymentRequirementsSelector,
  pinExactEip3009Offer,
  toSdkPaymentRequirements,
} from "../x402-buyer/offer-pin.ts";
import {
  buildPinnedPaymentRequired,
} from "../x402-buyer/protocol-adapter.ts";
import type {
  PaymentRequiredEnvelope,
  PinnedPaymentOffer,
} from "../x402-buyer/types.ts";
import type { GuardedSignerAdapter } from "./guarded-signer-adapter.ts";
import type { LiveExecutionGate } from "./execution-gate.ts";
import type { ScopedExperimentalPermission } from "./experimental-permission.ts";
import { evaluateExperimentalPermission } from "./experimental-permission.ts";

export class LivePaymentError extends Error {
  readonly code:
    | "GATE_CLOSED"
    | "EXPERIMENTAL_DENIED"
    | "SIGNER_DISABLED"
    | "SIGNER_ADDRESS_MISMATCH"
    | "SDK_ERROR"
    | "PAYLOAD_INVALID"
    | "SIGN_LIMIT";
  constructor(code: LivePaymentError["code"], message: string) {
    super(message);
    this.name = "LivePaymentError";
    this.code = code;
  }
}

export type PreparedLivePayment = {
  readonly paymentSignatureHeader: string;
  readonly pinnedOffer: PinnedPaymentOffer;
  readonly signerCalls: number;
  readonly livePayment: true;
  readonly synthetic: false;
  readonly payerAddress: `0x${string}`;
};

/**
 * Construct + sign exactly one EIP-3009 TransferWithAuthorization payload
 * for the pinned offer. Fail-closed unless gate + experimental permission allow.
 */
export async function prepareLivePaymentPayload(input: {
  readonly envelope: PaymentRequiredEnvelope;
  readonly pinnedOffer: PinnedPaymentOffer;
  readonly adapter: GuardedSignerAdapter;
  readonly expectedPayer: `0x${string}`;
  readonly gate: LiveExecutionGate;
  readonly experimental: ScopedExperimentalPermission;
}): Promise<PreparedLivePayment> {
  if (!input.gate.open || !input.gate.realSigningAuthorized) {
    throw new LivePaymentError(
      "GATE_CLOSED",
      "live signing gate is closed",
    );
  }
  if (!input.gate.livePaymentAuthorized) {
    throw new LivePaymentError(
      "GATE_CLOSED",
      "live payment not authorized on gate",
    );
  }
  const experimental = evaluateExperimentalPermission(input.experimental);
  if (!experimental.allowed) {
    throw new LivePaymentError(
      "EXPERIMENTAL_DENIED",
      `experimental permission denied: ${"reasons" in experimental ? experimental.reasons.join("; ") : "unknown"}`,
    );
  }
  if (!input.adapter.realSigningEnabled) {
    throw new LivePaymentError(
      "SIGNER_DISABLED",
      "operator signer realSigningEnabled=false",
    );
  }
  if (
    !isAddressEqual(
      getAddress(input.adapter.address),
      getAddress(input.expectedPayer),
    )
  ) {
    throw new LivePaymentError(
      "SIGNER_ADDRESS_MISMATCH",
      "signer address ≠ authorized public payer",
    );
  }

  const pinned = input.pinnedOffer;
  const rePin = pinExactEip3009Offer({
    offer: toSdkPaymentRequirements(pinned),
    resourceUrl: pinned.resourceUrl,
  });
  assertSamePinnedOffer(pinned, rePin, "live-pre-payload");

  let signCalls = 0;
  const validatingSigner = {
    get address() {
      return input.adapter.address;
    },
    async signTypedData(params: {
      domain: Record<string, unknown>;
      types: Record<string, unknown>;
      primaryType: string;
      message: Record<string, unknown>;
    }) {
      signCalls += 1;
      if (signCalls > 1) {
        throw new LivePaymentError(
          "SIGN_LIMIT",
          "max one signed attempt exceeded",
        );
      }
      return input.adapter.signTypedData(params);
    },
  };

  const scheme = new ExactEvmScheme(validatingSigner);
  const selector = createPinnedPaymentRequirementsSelector(pinned);
  const client = new x402Client(
    selector as unknown as ConstructorParameters<typeof x402Client>[0],
  );
  client.register(pinned.network, scheme);
  client.setSpendControls(false);

  const pinnedRequired = buildPinnedPaymentRequired(input.envelope, pinned);

  let sdkPayload: {
    x402Version: number;
    accepted: Record<string, unknown>;
    payload: Record<string, unknown>;
    resource?: Record<string, unknown>;
    extensions?: Record<string, unknown>;
  };
  try {
    sdkPayload = (await client.createPaymentPayload(
      pinnedRequired as never,
    )) as typeof sdkPayload;
  } catch (err) {
    if (err instanceof LivePaymentError) throw err;
    throw new LivePaymentError(
      "SDK_ERROR",
      `createPaymentPayload failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (signCalls !== 1) {
    throw new LivePaymentError(
      "SIGN_LIMIT",
      `expected exactly 1 sign call, got ${signCalls}`,
    );
  }

  assertAddressesEqual(
    pinned.payTo,
    String(sdkPayload.accepted.payTo),
    "accepted.payTo",
  );
  assertAddressesEqual(
    pinned.asset,
    String(sdkPayload.accepted.asset),
    "accepted.asset",
  );
  if (String(sdkPayload.accepted.amount) !== pinned.amount) {
    throw new LivePaymentError(
      "PAYLOAD_INVALID",
      "accepted.amount drifted from pin",
    );
  }

  const http = new x402HTTPClient(client);
  const headers = http.encodePaymentSignatureHeader(sdkPayload as never);
  const paymentSignatureHeader = headers["PAYMENT-SIGNATURE"];
  if (!paymentSignatureHeader) {
    throw new LivePaymentError(
      "PAYLOAD_INVALID",
      "SDK did not encode PAYMENT-SIGNATURE",
    );
  }

  return {
    paymentSignatureHeader,
    pinnedOffer: pinned,
    signerCalls: signCalls,
    livePayment: true,
    synthetic: false,
    payerAddress: getAddress(input.adapter.address) as `0x${string}`,
  };
}
