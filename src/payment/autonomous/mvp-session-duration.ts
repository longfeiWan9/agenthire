/**
 * Session activation duration parameterization (D18.4-D).
 * Max remains DEMO_SESSION_ACTIVATION_TTL_SEC (60 minutes).
 * Expiry starts at activation, not creation.
 */

import { DEMO_SESSION_ACTIVATION_TTL_SEC } from "./eip3009-demo-session-lifecycle-core.ts";

export const MVP_ALLOWED_DURATION_MINUTES = [15, 30, 45, 60] as const;
export type MvpDurationMinutes = (typeof MVP_ALLOWED_DURATION_MINUTES)[number];
export const MVP_DEFAULT_DURATION_MINUTES: MvpDurationMinutes = 60;
export const MVP_MAX_DURATION_MINUTES = 60;
export const MVP_MAX_DURATION_SEC = DEMO_SESSION_ACTIVATION_TTL_SEC;

export function isAllowedDurationMinutes(
  value: unknown,
): value is MvpDurationMinutes {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    (MVP_ALLOWED_DURATION_MINUTES as readonly number[]).includes(value)
  );
}

export function parseDurationMinutes(raw: unknown):
  | { readonly ok: true; readonly minutes: MvpDurationMinutes; readonly seconds: number }
  | { readonly ok: false; readonly reason: string } {
  const n =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && raw.trim() !== ""
        ? Number(raw)
        : NaN;
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    return { ok: false, reason: "invalid_duration" };
  }
  if (n > MVP_MAX_DURATION_MINUTES) {
    return { ok: false, reason: "duration_exceeds_max_60" };
  }
  if (!isAllowedDurationMinutes(n)) {
    return { ok: false, reason: "unsupported_duration" };
  }
  return { ok: true, minutes: n, seconds: n * 60 };
}

/** Resolve stored TTL seconds; legacy records without the field use 60 minutes. */
export function resolveActivationTtlSec(
  stored: number | null | undefined,
): number {
  if (
    typeof stored === "number" &&
    Number.isInteger(stored) &&
    stored > 0 &&
    stored <= MVP_MAX_DURATION_SEC &&
    MVP_ALLOWED_DURATION_MINUTES.includes((stored / 60) as MvpDurationMinutes)
  ) {
    return stored;
  }
  return MVP_MAX_DURATION_SEC;
}
