/**
 * D18.5-B3 — Base Mainnet wallet payment is not blocked by the acceptance window.
 * A fresh 402 quote may load when self-service + paid x402 are armed.
 * The quote does not sign or pay. Default env stays fixture-only.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveUnpaidQuotePolicy } from "../src/payment/execution-prep/unpaid-quote-policy.ts";
import { resolveManualPaymentPolicy } from "../src/payment/execution-prep/manual-payment-policy.ts";

describe("D18.5-B3 mainnet wallet gateway", () => {
  it("keeps network quotes off unless self-service paid x402 is armed", () => {
    const closed = resolveUnpaidQuotePolicy({});
    expect(closed.allowNetworkUnpaidRequest).toBe(false);
    expect(closed.paidExecutionGateOpen).toBe(false);

    const selfServiceUnpaid = resolveUnpaidQuotePolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "self-service",
    });
    expect(selfServiceUnpaid.allowNetworkUnpaidRequest).toBe(false);
    expect(selfServiceUnpaid.paidExecutionGateOpen).toBe(false);

    const networkFlagAlone = resolveUnpaidQuotePolicy({
      AGENTHIRE_UNPAID_QUOTE_NETWORK: "1",
    });
    expect(networkFlagAlone.allowNetworkUnpaidRequest).toBe(false);
  });

  it("allows a fresh Mainnet quote when self-service and paid x402 are armed", () => {
    const policy = resolveUnpaidQuotePolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "self-service",
      AGENTHIRE_MVP_PAID_X402: "YES",
    });
    expect(policy.acquisitionEnabled).toBe(true);
    expect(policy.allowNetworkUnpaidRequest).toBe(true);
    expect(policy.paidExecutionGateOpen).toBe(false);
    expect(policy.optionBActive).toBe(false);
    expect(policy.note).toMatch(/does not pay/i);

    const paid = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "self-service",
      AGENTHIRE_MVP_PAID_X402: "YES",
    });
    expect(paid.mode).toBe("self-service");
    expect(paid.liveNetworkPaymentEnabled).toBe(true);
    expect(paid.authorizeUiAvailable).toBe(true);
    expect(paid.constraints.chainId).toBe(8453);
    expect(paid.constraints.perHireMaxAtomic).toBe("1000");
    expect(paid.constraints.maxPaidAttemptsPerHire).toBe(1);
  });

  it("tells the payment review that a connected wallet can pay after confirmation", () => {
    const review = readFileSync(
      join(process.cwd(), "src/ui/payment-review-display.ts"),
      "utf8",
    );
    const panel = readFileSync(
      join(process.cwd(), "components/BrowserWalletPaymentPanel.tsx"),
      "utf8",
    );
    expect(review).toMatch(/mainnetWalletPaymentOpen/);
    expect(review).toMatch(/confirm a fresh quote in your wallet/i);
    expect(review).not.toMatch(/Paid execution stays closed/);
    expect(panel).toMatch(/mainnetWalletPaymentOpen: liveManualArmed/);
    expect(panel).toMatch(
      /data-mainnet-authorize-executable=\{String\(liveManualArmed\)\}/,
    );
    expect(panel).not.toMatch(/Paid execution stays separately gated/);
  });
});
