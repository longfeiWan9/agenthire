/**
 * D9.3-A — Closed live-execution gate.
 *
 * Real signer invocation and live paid transport require this gate open.
 * D9.3-A keeps it closed (NO_EXCEPTION_ACTIVATION / NO_REAL_SIGNING / NO_LIVE_PAYMENT).
 */

export type LiveExecutionGate = {
  readonly open: boolean;
  readonly reason: string;
  readonly optionBActive: boolean;
  readonly realSigningAuthorized: boolean;
  readonly livePaymentAuthorized: boolean;
};

export const CLOSED_LIVE_EXECUTION_GATE: LiveExecutionGate = {
  open: false,
  reason: "D9.3-A keeps live execution closed pending human authorization",
  optionBActive: false,
  realSigningAuthorized: false,
  livePaymentAuthorized: false,
};

export function assertLiveExecutionClosed(gate: LiveExecutionGate = CLOSED_LIVE_EXECUTION_GATE): void {
  if (gate.open) {
    throw new Error("Live execution gate must remain closed in D9.3-A");
  }
  if (gate.optionBActive !== false) {
    throw new Error("Option B must remain inactive in D9.3-A");
  }
}
