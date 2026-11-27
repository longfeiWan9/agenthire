/**
 * D9.2-A2 — Official x402 SDK protocol adapter (offline / mock signer only).
 *
 * Uses @x402/core x402Client + x402HTTPClient and @x402/evm ExactEvmScheme.
 * Does not use wrapFetchWithPayment. Does not call facilitator /verify or /settle.
 */

import { ExactEvmScheme } from "@x402/evm";
import { x402Client } from "@x402/core/client";
import { x402HTTPClient } from "@x402/core/http";
import { getAddress, isAddressEqual } from "viem";
import { requireOfflineMockPrep } from "./gates.ts";
import {
  createGuardedMockSigner,
  type GuardedMockSigner,
  SYNTHETIC_EIP3009_SIGNATURE,
} from "./mock-signer.ts";
import {
  assertAddressesEqual,
  assertSamePinnedOffer,
  createPinnedPaymentRequirementsSelector,
  findPinnedAcceptIndex,
  OfferPinError,
  pinExactEip3009Offer,
  toSdkPaymentRequirements,
} from "./offer-pin.ts";
import type {
  BuyerAuthorizationGate,
  BuyerClientErrorCode,
  MockPaymentPayload,
  PaymentRequiredEnvelope,
  PinnedPaymentOffer,
} from "./types.ts";

export class BuyerProtocolError extends Error {
  readonly code: BuyerClientErrorCode;
  constructor(code: BuyerClientErrorCode, message: string) {
    super(message);
    this.name = "BuyerProtocolError";
    this.code = code;
  }
}

export type PreparedMockPayment = {
  readonly payload: MockPaymentPayload;
  readonly paymentSignatureHeader: string;
  readonly pinnedOffer: PinnedPaymentOffer;
  readonly signerCalls: number;
  readonly eip3009TransferMode: PinnedPaymentOffer["eip3009TransferMode"];
  readonly sdkPackages: {
    readonly core: "@x402/core@2.32.0";
    readonly evm: "@x402/evm@2.32.0";
    readonly fetch: null;
  };
  readonly livePayment: false;
  readonly settlementEligible: false;
};

function chainIdFromNetwork(network: string): number {
  if (network === "eip155:8453") return 8453;
  if (network === "eip155:84532") return 84532;
  throw new BuyerProtocolError("UNSUPPORTED_NETWORK", network);
}

function validateTypedDataAgainstPin(
  pinned: PinnedPaymentOffer,
  domain: Record<string, unknown>,
  message: Record<string, unknown>,
): void {
  const expectedChainId = chainIdFromNetwork(pinned.network);
  if (Number(domain.chainId) !== expectedChainId) {
    throw new BuyerProtocolError(
      "TYPED_DATA_VALIDATION_FAILED",
      `typed-data chainId ${String(domain.chainId)} ≠ ${expectedChainId}`,
    );
  }
  assertAddressesEqual(
    pinned.asset,
    String(domain.verifyingContract ?? ""),
    "verifyingContract",
  );
  if (String(domain.name) !== String(pinned.extra.name)) {
    throw new BuyerProtocolError(
      "TYPED_DATA_VALIDATION_FAILED",
      "typed-data domain.name mismatch vs pinned extra.name",
    );
  }
  if (String(domain.version) !== String(pinned.extra.version)) {
    throw new BuyerProtocolError(
      "TYPED_DATA_VALIDATION_FAILED",
      "typed-data domain.version mismatch vs pinned extra.version",
    );
  }
  assertAddressesEqual(pinned.payTo, String(message.to ?? ""), "authorization.to");
  const value = message.value;
  const valueStr =
    typeof value === "bigint" ? value.toString() : String(value ?? "");
  if (valueStr !== pinned.amount) {
    throw new BuyerProtocolError(
      "TYPED_DATA_VALIDATION_FAILED",
      `authorization.value ${valueStr} ≠ pinned amount ${pinned.amount}`,
    );
  }
}

function validatePayloadAgainstPin(
  pinned: PinnedPaymentOffer,
  accepted: Record<string, unknown>,
  payloadBody: Record<string, unknown>,
): void {
  const acceptedPin = pinExactEip3009Offer({
    offer: accepted,
    resourceUrl: pinned.resourceUrl,
  });
  assertSamePinnedOffer(pinned, acceptedPin, "paymentPayload.accepted");

  const signature = payloadBody.signature;
  if (signature !== SYNTHETIC_EIP3009_SIGNATURE) {
    throw new BuyerProtocolError(
      "PAYLOAD_VALIDATION_FAILED",
      "payload signature is not the offline synthetic mock signature",
    );
  }
  const authorization = payloadBody.authorization;
  if (
    authorization == null ||
    typeof authorization !== "object" ||
    Array.isArray(authorization)
  ) {
    throw new BuyerProtocolError(
      "PAYLOAD_VALIDATION_FAILED",
      "payload.authorization missing",
    );
  }
  const auth = authorization as Record<string, unknown>;
  assertAddressesEqual(pinned.payTo, String(auth.to ?? ""), "payload.authorization.to");
  if (String(auth.value ?? "") !== pinned.amount) {
    throw new BuyerProtocolError(
      "PAYLOAD_VALIDATION_FAILED",
      "payload.authorization.value mismatch",
    );
  }
}

/**
 * Build a single-accept PaymentRequired for the SDK so selectPaymentRequirements
 * cannot choose a different offer.
 */
export function buildPinnedPaymentRequired(
  envelope: PaymentRequiredEnvelope,
  pinned: PinnedPaymentOffer,
): PaymentRequiredEnvelope {
  findPinnedAcceptIndex(envelope, pinned);
  return {
    x402Version: 2,
    error: envelope.error,
    resource: envelope.resource,
    accepts: [toSdkPaymentRequirements(pinned)],
    extensions: envelope.extensions,
  };
}

export type PrepareMockPaymentInput = {
  readonly envelope: PaymentRequiredEnvelope;
  readonly pinnedOffer: PinnedPaymentOffer;
  readonly gate: BuyerAuthorizationGate;
  readonly signer?: GuardedMockSigner;
};

/**
 * Offline SDK exercise: ExactEvmScheme.createPaymentPayload via x402Client
 * with pinned selector + guarded mock signer.
 */
export async function prepareMockPaymentPayload(
  input: PrepareMockPaymentInput,
): Promise<PreparedMockPayment> {
  requireOfflineMockPrep(input.gate);

  const pinned = input.pinnedOffer;
  // Re-validate pin against scope.
  const rePin = pinExactEip3009Offer({
    offer: toSdkPaymentRequirements(pinned),
    resourceUrl: pinned.resourceUrl,
  });
  assertSamePinnedOffer(pinned, rePin, "pre-payload");

  const signer =
    input.signer ??
    createGuardedMockSigner({ mode: "OFFLINE_SYNTHETIC_ONLY" });

  if (signer.mode !== "OFFLINE_SYNTHETIC_ONLY") {
    throw new BuyerProtocolError(
      "SIGNER_NOT_ARMED",
      "prepareMockPaymentPayload requires OFFLINE_SYNTHETIC_ONLY mock signer",
    );
  }

  const validatingSigner = {
    get address() {
      return signer.address;
    },
    async signTypedData(params: {
      domain: Record<string, unknown>;
      types: Record<string, unknown>;
      primaryType: string;
      message: Record<string, unknown>;
    }) {
      validateTypedDataAgainstPin(pinned, params.domain, params.message);
      return signer.signTypedData(params);
    },
  };

  const scheme = new ExactEvmScheme(validatingSigner);
  const selector = createPinnedPaymentRequirementsSelector(pinned);
  const client = new x402Client(
    selector as unknown as ConstructorParameters<typeof x402Client>[0],
  );
  client.register(pinned.network, scheme);
  // Spend controls can block tiny test amounts depending on defaults; offline
  // mock path disables them explicitly (still no live payment).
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
    if (
      err instanceof OfferPinError ||
      err instanceof BuyerProtocolError
    ) {
      throw err;
    }
    throw new BuyerProtocolError(
      "SDK_ERROR_FAIL_CLOSED",
      `SDK createPaymentPayload failed closed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }

  validatePayloadAgainstPin(
    pinned,
    sdkPayload.accepted as Record<string, unknown>,
    sdkPayload.payload,
  );

  // Confirm payTo/asset still match after any SDK address normalization.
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
  if (!isAddressEqual(getAddress(pinned.asset), getAddress(String(sdkPayload.accepted.asset)))) {
    throw new BuyerProtocolError("OFFER_PIN_MISMATCH", "asset drifted after SDK");
  }

  const http = new x402HTTPClient(client);
  const headers = http.encodePaymentSignatureHeader(sdkPayload as never);
  const paymentSignatureHeader = headers["PAYMENT-SIGNATURE"];
  if (!paymentSignatureHeader) {
    throw new BuyerProtocolError(
      "PAYLOAD_VALIDATION_FAILED",
      "SDK did not encode PAYMENT-SIGNATURE header",
    );
  }

  const mockPayload: MockPaymentPayload = {
    x402Version: sdkPayload.x402Version,
    accepted: pinned,
    payload: sdkPayload.payload,
    resource: sdkPayload.resource,
    extensions: sdkPayload.extensions,
    synthetic: true,
    executable: false,
    settlementEligible: false,
  };

  return {
    payload: mockPayload,
    paymentSignatureHeader,
    pinnedOffer: pinned,
    signerCalls: signer.calls.length,
    eip3009TransferMode: pinned.eip3009TransferMode,
    sdkPackages: {
      core: "@x402/core@2.32.0",
      evm: "@x402/evm@2.32.0",
      fetch: null,
    },
    livePayment: false,
    settlementEligible: false,
  };
}

/** Reject common out-of-scope schemes without invoking SDK signing. */
export function assertSchemeInBuyerScope(scheme: string): void {
  if (scheme === "exact") return;
  throw new BuyerProtocolError(
    "UNSUPPORTED_SCHEME",
    `scheme "${scheme}" out of D9.2-A2 scope (exact/EIP-3009 only; no upto/auth-capture/agentcoin-escrow)`,
  );
}
