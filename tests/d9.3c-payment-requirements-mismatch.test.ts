/**
 * D9.3-C — Offline diagnosis of "No matching payment requirements".
 * MOCK_SIGNER only. NO_REAL_SIGNING / NO_LIVE_PAYMENT / NO_REPLAY.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getAddress } from "viem";
import {
  acceptedMatchesAdvertised,
  mergeGate,
  pinExactEip3009Offer,
  prepareMockPaymentPayload,
  toSdkPaymentRequirements,
  type PaymentRequiredEnvelope,
} from "../src/payment/x402-buyer/index.ts";

const unpaid = JSON.parse(
  readFileSync(
    join(
      process.cwd(),
      "docs/day9/evidence/d93b/d93b-stage2-unpaid.payment-required.decoded.json",
    ),
    "utf8",
  ),
) as PaymentRequiredEnvelope;

const rejected = JSON.parse(
  readFileSync(
    join(
      process.cwd(),
      "docs/day9/evidence/d93b/d93b-stage2-paid-response.payment-required.decoded.json",
    ),
    "utf8",
  ),
) as PaymentRequiredEnvelope;

describe("D9.3-C three-way requirements diagnosis", () => {
  it("unpaid vs rejected accepts are identical (server offer unchanged)", () => {
    expect(rejected.error).toBe("No matching payment requirements");
    expect(unpaid.accepts[0]).toEqual(rejected.accepts[0]);
  });

  it("CONFIRMED: checksum-normalized accepted.payTo fails deepEqual vs advertised", () => {
    const advertised = unpaid.accepts[0]!;
    const checksumPayTo = getAddress(String(advertised.payTo));
    expect(checksumPayTo).not.toBe(advertised.payTo);
    const badAccepted = {
      ...advertised,
      payTo: checksumPayTo,
    };
    expect(
      acceptedMatchesAdvertised({
        advertised,
        accepted: badAccepted,
      }),
    ).toBe(false);
  });

  it("correction: wirePayTo echo makes accepted match advertised", async () => {
    const pinned = pinExactEip3009Offer({
      offer: unpaid.accepts[0]!,
      resourceUrl:
        typeof unpaid.resource?.url === "string" ? unpaid.resource.url : null,
    });
    expect(pinned.wirePayTo).toBe(String(unpaid.accepts[0]!.payTo));
    expect(pinned.payTo).toBe(getAddress(String(unpaid.accepts[0]!.payTo)));
    expect(pinned.wirePayTo).not.toBe(pinned.payTo);

    const sdkReq = toSdkPaymentRequirements(pinned);
    expect(sdkReq.payTo).toBe(pinned.wirePayTo);
    expect(
      acceptedMatchesAdvertised({
        advertised: unpaid.accepts[0]!,
        accepted: sdkReq,
      }),
    ).toBe(true);

    const prepared = await prepareMockPaymentPayload({
      envelope: unpaid,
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
    expect(decoded.accepted.payTo).toBe(String(unpaid.accepts[0]!.payTo));
    expect(
      acceptedMatchesAdvertised({
        advertised: unpaid.accepts[0]!,
        accepted: decoded.accepted,
      }),
    ).toBe(true);
    // Stage 2 live header length matched pre-fix mock length (1136); after
    // wire-casing fix length may shift by checksum delta only — still synthetic.
    expect(prepared.livePayment).toBe(false);
  });
});
