/**
 * D13.7-A — Payment UX correction (Agent402 context + compact shared review).
 * OFFLINE_ONLY / CREDENTIAL_FREE / NO_LIVE_PAYMENT / GATE_CLOSED / D13.5B_EXHAUSTED
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startApplicationHire } from "../src/hiring/application-hiring-service.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import {
  buildCompactHireProposalDisplay,
  buildCompactPaymentReviewDisplay,
  formatFeeAmountLabel,
  humanNetworkLabel,
  isSyntheticMockRecipient,
  SYNTHETIC_MOCK_RECIPIENT,
} from "../src/ui/payment-review-display.ts";

const REPO = process.cwd();

function read(path: string): string {
  return readFileSync(join(REPO, path), "utf8");
}

describe("D13.7-A fee / network display helpers", () => {
  it("collapses duplicate USDC and formats displayUsdc once", () => {
    expect(formatFeeAmountLabel("0.001 USDC", "USDC")).toBe("0.001 USDC");
    expect(formatFeeAmountLabel("0.001 USDC USDC", "USDC")).toBe("0.001 USDC");
    expect(formatFeeAmountLabel("0.001000", "USDC")).toBe("0.001 USDC");
    expect(humanNetworkLabel("eip155:8453")).toBe("Base Mainnet");
    expect(humanNetworkLabel("eip155:84532")).toBe("Base Sepolia");
    expect(isSyntheticMockRecipient(SYNTHETIC_MOCK_RECIPIENT)).toBe(true);
    expect(
      isSyntheticMockRecipient("0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0"),
    ).toBe(false);
  });
});

describe("D13.7-A Agent402 payment context truthfulness", () => {
  it("binds Agent402 draft to Base Mainnet facts without synthetic recipient", () => {
    const prepared = startApplicationHire(
      {
        text: "Validate this JSON against my schema.",
        structuredInputs: {
          data: { name: "Alice", age: 30 },
          schema: {
            type: "object",
            required: ["name", "age"],
            properties: {
              name: { type: "string" },
              age: { type: "number" },
            },
          },
        },
      },
      { repoRoot: REPO },
    );

    expect(prepared.pathKind).toBe("agent402-draft");
    expect(prepared.registrationNetwork).toBe("eip155:8453");

    const proposal = buildCompactHireProposalDisplay(prepared);
    expect(proposal.network.caip2).toBe("eip155:8453");
    expect(proposal.network.label).toBe("Base Mainnet");
    expect(proposal.fee.kind).toBe("historical-estimate");
    expect(proposal.fee.amountLabel).toMatch(/^0\.001\s*USDC$/);

    const review = buildCompactPaymentReviewDisplay({ view: prepared });
    expect(review.freshQuotePresent).toBe(false);
    expect(review.network.caip2).toBe("eip155:8453");
    expect(review.network.label).toBe("Base Mainnet");
    expect(review.network.caip2).not.toBe("eip155:84532");
    expect(review.fee.amountLabel).toBe("0.001 USDC");
    expect(review.fee.amountLabel).not.toMatch(/USDC USDC/);
    expect(review.recipient.kind).toBe("historical-estimate");
    expect(review.recipient.address).toBe(
      "0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0",
    );
    expect(isSyntheticMockRecipient(review.recipient.address)).toBe(false);
    expect(review.quoteStatus.kind).toBe("historical-estimate");
    expect(review.unavailableMessage).toMatch(
      /Connect Wallet|auto-bind|unavailable|exhausted|closed|Offline demo/i,
    );
    expect(review.unavailableMessage).not.toMatch(
      /D13\.5-B permission is exhausted/i,
    );

    const fresh = buildCompactPaymentReviewDisplay({
      view: prepared,
      freshAuth: {
        amountHuman: "0.001 USDC",
        network: "eip155:8453",
        wirePayTo: "0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0",
        scheme: "exact",
        quoteFreshUntilCst: "future",
        quoteStillFresh: true,
      },
    });
    expect(fresh.freshQuotePresent).toBe(true);
    expect(fresh.fee.kind).toBe("fresh");
    expect(fresh.fee.amountLabel).toBe("0.001 USDC");
    expect(fresh.unavailableMessage).toBeNull();
  });

  it("keeps gate closed and does not hardcode Mainnet over a live auth context", () => {
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    const prepared = startApplicationHire(
      {
        text: "Validate this JSON against my schema.",
        structuredInputs: {
          data: { name: "Alice", age: 30 },
          schema: {
            type: "object",
            required: ["name", "age"],
            properties: {
              name: { type: "string" },
              age: { type: "number" },
            },
          },
        },
      },
      { repoRoot: REPO },
    );
    const sepoliaFresh = buildCompactPaymentReviewDisplay({
      view: prepared,
      freshAuth: {
        amountHuman: "0.001 USDC",
        network: "eip155:84532",
        wirePayTo: "0x1111111111111111111111111111111111111111",
        quoteStillFresh: true,
      },
    });
    // Fresh auth wins — UI must not overwrite a wrong quote with hardcoded Mainnet.
    expect(sepoliaFresh.network.caip2).toBe("eip155:84532");
    expect(sepoliaFresh.network.label).toBe("Base Sepolia");
  });
});

describe("D13.7-A shared compact product surface", () => {
  it("wires shared cards into hire + payment panels", () => {
    const review = read("components/ApplicationHireReview.tsx");
    const panel = read("components/BrowserWalletPaymentPanel.tsx");
    const proposalCard = read("components/HireProposalCard.tsx");
    const paymentCard = read("components/PaymentReviewCard.tsx");
    const display = read("src/ui/payment-review-display.ts");

    expect(review).toMatch(/HireProposalCard/);
    expect(review).toMatch(/buildCompactHireProposalDisplay/);
    expect(proposalCard).toMatch(
      /Prepared hire — preparing a hire does not authorize payment/,
    );
    expect(panel).toMatch(/PaymentReviewCard/);
    expect(panel).toMatch(/buildCompactPaymentReviewDisplay/);
    expect(panel).not.toMatch(/reviewAmount\} \{reviewAsset/);
    expect(paymentCard).toMatch(/payment-review-fee/);
    expect(paymentCard).toMatch(/payment-review-network/);
    expect(paymentCard).toMatch(/payment-review-recipient/);
    expect(display).toMatch(/SYNTHETIC_MOCK_RECIPIENT/);
    expect(panel).toMatch(/CLOSED_LIVE_EXECUTION_GATE/);
    expect(panel).toMatch(/Authorize payment \(NOT_EXECUTABLE — PGA not authorized\)/);
    expect(panel).toMatch(/browser-wallet-offline-demo/);
    expect(panel).toMatch(/payment-developer-surface/);
  });
});
