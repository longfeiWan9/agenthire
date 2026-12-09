/**
 * D15.3-D4D-B — Gate 3 funding / gas plan (prepare only — do not execute).
 */

import {
  GATE2_HYBRID_SA,
  GATE2_OWNER_EOA,
  GATE2_USDC,
} from "./gate2-identities.ts";
import {
  GATE2B_PROPOSED_PER_PAYMENT_PREFERENCE_ATOMIC,
  GATE2B_PROPOSED_PERIOD_AMOUNT_ATOMIC,
} from "./base-sepolia-gate2b-authorization-package.ts";
import { formatUsdcAtomic } from "./policy-presentation.ts";

export const GATE3_FUNDING_PLAN_VERSION =
  "d153d4d-b-gate3-funding-plan@1" as const;

export function buildGate3FundingPlan(): {
  readonly version: typeof GATE3_FUNDING_PLAN_VERSION;
  readonly authorized: false;
  readonly label: "NOT AUTHORIZED — no funding / no txs";
  readonly usdc: {
    readonly token: typeof GATE2_USDC;
    readonly destination: typeof GATE2_HYBRID_SA;
    readonly proposedAmountAtomic: bigint;
    readonly proposedAmountUsdc: string;
    readonly source: string;
    readonly note: string;
  };
  readonly eth: {
    readonly neededOnHybrid: boolean;
    readonly why: string;
    readonly gasPayer: typeof GATE2_OWNER_EOA | "bundler-sponsored-later";
    readonly route: string;
    readonly note: string;
  };
  readonly paymentAttempt: {
    readonly ceilingUsdc: string;
    readonly attempts: 1;
    readonly retries: false;
    readonly fallback: false;
  };
  readonly sellerFacilitatorChecks: readonly string[];
  readonly uncertainSettlementResponse: readonly string[];
} {
  const amount = GATE2B_PROPOSED_PERIOD_AMOUNT_ATOMIC;
  const onePay = GATE2B_PROPOSED_PER_PAYMENT_PREFERENCE_ATOMIC;
  return {
    version: GATE3_FUNDING_PLAN_VERSION,
    authorized: false,
    label: "NOT AUTHORIZED — no funding / no txs",
    usdc: {
      token: GATE2_USDC,
      destination: GATE2_HYBRID_SA,
      proposedAmountAtomic: amount,
      proposedAmountUsdc: formatUsdcAtomic(amount),
      source:
        "PO-controlled Base Sepolia USDC faucet / prior test balance — never Cursor-held keys",
      note: "Fund Hybrid ≤ one period ceiling so theoretical multi-period exposure cannot materialize without re-funding.",
    },
    eth: {
      neededOnHybrid: false,
      why: "ERC-7710 redeem gas is paid by the MetaMask facilitator/redeemer path, not by Hybrid native balance for the USDC transfer itself. Hybrid may need tiny ETH later only if owner-initiated ERC-4337 revoke UserOps are self-funded without a paymaster.",
      gasPayer: GATE2_OWNER_EOA,
      route:
        "Gate 3 funding txs: owner EOA → Hybrid USDC transfer (asset). Separate optional owner→Hybrid dust ETH only if revoke UserOps will be self-funded. Do not confuse gas payer with USDC payment asset owner (Hybrid).",
      note: "Tx fee payer ≠ payment asset owner.",
    },
    paymentAttempt: {
      ceilingUsdc: formatUsdcAtomic(onePay),
      attempts: 1,
      retries: false,
      fallback: false,
    },
    sellerFacilitatorChecks: [
      "Lab seller HTTPS health + unpaid 402 shape (network/asset/payTo/erc7710)",
      "MetaMask Base Sepolia /supported still lists erc7710 + prod redeemers",
      "Redeemer allowlist in parent matches facilitatorAddresses in 402",
      "Hybrid USDC balance ≥ intended one payment and ≤ period ceiling",
    ],
    uncertainSettlementResponse: [
      "If facilitator settle returns ambiguous / timeout: do NOT retry; do NOT fulfill; mark attempt failed",
      "If on-chain Transfer to payTo not observed: treat as failed; no second attempt without new PO auth",
      "If reverted UserOp/redeem: capture revert; leave seller unpaid; fail closed",
      "Never present local Anvil receipts as public settlement",
    ],
  };
}
