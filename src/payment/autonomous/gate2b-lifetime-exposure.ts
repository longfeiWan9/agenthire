/**
 * D15.3-D4D-B — Theoretical lifetime exposure under a period ceiling.
 * Does NOT treat periodAmount as a lifetime max.
 */

export function countPeriodWindowsInTtl(input: {
  readonly ttlSeconds: number;
  readonly periodDurationSeconds: number;
}): number {
  if (input.ttlSeconds <= 0 || input.periodDurationSeconds <= 0) {
    throw new Error("ttl and periodDuration must be positive");
  }
  // Windows [start + k*P, start + (k+1)*P) that intersect [start, start+ttl).
  return Math.ceil(input.ttlSeconds / input.periodDurationSeconds);
}

export function computeTheoreticalLifetimeExposureAtomic(input: {
  readonly periodAmountAtomic: bigint;
  readonly ttlSeconds: number;
  readonly periodDurationSeconds: number;
}): {
  readonly periodWindows: number;
  readonly theoreticalMaxAtomic: bigint;
  readonly note: string;
} {
  const periodWindows = countPeriodWindowsInTtl(input);
  const theoreticalMaxAtomic =
    input.periodAmountAtomic * BigInt(periodWindows);
  return {
    periodWindows,
    theoreticalMaxAtomic,
    note:
      "Theoretical max assumes Hybrid stays funded to the period ceiling across every window until Timestamp expiry. Actual loss ≤ min(Hybrid USDC balance, theoretical max). Period resets at startDate + k*periodDuration; a final partial calendar day still opens a full period window.",
  };
}
