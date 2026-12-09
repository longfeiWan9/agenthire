/**
 * D15.3-D4A — Clearly labeled OFFLINE fixture values for Gate 2 preview tests.
 * NOT a PO spend decision. Do not treat as authorized amounts or expiry.
 */

import type { Address, Hex } from "viem";
import { GATE2_USDC } from "./gate2-identities.ts";

export const GATE2_OFFLINE_FIXTURE_LABEL =
  "OFFLINE_FIXTURE_ONLY — not a PO spend decision; amounts and expiry are for tests/preview only" as const;

/**
 * Deterministic fixture salt (uint256-compatible hex).
 * Changing this changes the delegation hash (replay-sensitive).
 */
export const GATE2_FIXTURE_SALT =
  "0x00000000000000000000000000000000000000000000000000000000000d4a01" as Hex;

/** Anvil-style session delegate (offline identity only). */
export const GATE2_FIXTURE_DELEGATE =
  "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;

/** Offline redeemer / facilitator fixture (Anvil #2). */
export const GATE2_FIXTURE_REDEEMER =
  "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as Address;

/** Restricted payTo / recipient fixture. */
export const GATE2_FIXTURE_PAY_TO =
  "0x00000000000000000000000000000000000000A4" as Address;

/** Aggregate period ceiling: 0.003 USDC (6 decimals). */
export const GATE2_FIXTURE_PERIOD_AMOUNT_ATOMIC = 3_000n;

/**
 * Product soft preference for per-payment (0.002 USDC).
 * NOT independently encoded as a separate on-chain enforcer —
 * the parent-level period aggregate is the enforceable ceiling.
 */
export const GATE2_FIXTURE_PER_PAYMENT_ATOMIC = 2_000n;

export const GATE2_FIXTURE_PERIOD_DURATION_SECONDS = 86_400;

/** Fixed start: 2024-12-09T00:00:00Z */
export const GATE2_FIXTURE_START_UNIX = 1_733_702_400;

/** Fixed expiry: 2024-12-10T00:00:00Z (24h window for offline preview). */
export const GATE2_FIXTURE_EXPIRY_UNIX = 1_733_788_800;

export const GATE2_FIXTURE_TOKEN = GATE2_USDC;

export type Gate2OfflineFixture = {
  readonly label: typeof GATE2_OFFLINE_FIXTURE_LABEL;
  readonly salt: Hex;
  readonly delegate: Address;
  readonly redeemer: Address;
  readonly payTo: Address;
  readonly token: typeof GATE2_USDC;
  readonly periodAmountAtomic: bigint;
  readonly perPaymentAtomicPreference: bigint;
  readonly periodDurationSeconds: number;
  readonly startUnix: number;
  readonly expiryUnix: number;
};

export function gate2OfflineFixture(): Gate2OfflineFixture {
  return {
    label: GATE2_OFFLINE_FIXTURE_LABEL,
    salt: GATE2_FIXTURE_SALT,
    delegate: GATE2_FIXTURE_DELEGATE,
    redeemer: GATE2_FIXTURE_REDEEMER,
    payTo: GATE2_FIXTURE_PAY_TO,
    token: GATE2_FIXTURE_TOKEN,
    periodAmountAtomic: GATE2_FIXTURE_PERIOD_AMOUNT_ATOMIC,
    perPaymentAtomicPreference: GATE2_FIXTURE_PER_PAYMENT_ATOMIC,
    periodDurationSeconds: GATE2_FIXTURE_PERIOD_DURATION_SECONDS,
    startUnix: GATE2_FIXTURE_START_UNIX,
    expiryUnix: GATE2_FIXTURE_EXPIRY_UNIX,
  };
}
