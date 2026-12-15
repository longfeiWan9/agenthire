/**
 * Shared Execute Hire routing decisions (D18.4-C / D18.5-B).
 * Pure — no I/O. UI and behavioral harness share this boundary so
 * source-string checks are not the only evidence of routing.
 */

export type ExecuteHirePaymentMode = "manual" | "autonomous";

export type ExecuteHireCapability = {
  readonly manualPayment: boolean;
  readonly autonomousPayment: boolean;
};

export type ExecuteHireRouteDecision =
  | {
      readonly action: "invoke_manual";
      readonly reason: null;
    }
  | {
      readonly action: "invoke_autonomous";
      readonly reason: null;
    }
  | {
      readonly action: "block";
      readonly reason: string;
      readonly blockedHandler: "manual" | "autonomous" | "either";
    };

/**
 * Decide which payment handler (if any) may run for Execute Hire.
 * Manual never falls through to autonomous; unsupported modes block visibly.
 */
export function decideExecuteHireRoute(input: {
  readonly paymentMode: ExecuteHirePaymentMode;
  readonly capability: ExecuteHireCapability;
}): ExecuteHireRouteDecision {
  if (input.paymentMode === "manual") {
    if (!input.capability.manualPayment) {
      return {
        action: "block",
        reason:
          "Manual payment is not supported for this QuickNode service. Select Pay autonomously, or this method stays blocked.",
        blockedHandler: "either",
      };
    }
    return { action: "invoke_manual", reason: null };
  }

  // autonomous mode
  if (!input.capability.autonomousPayment) {
    return {
      action: "block",
      reason:
        "Autonomous payment is not supported for this service. Select Pay manually, or this method stays blocked.",
      blockedHandler: "autonomous",
    };
  }
  return { action: "invoke_autonomous", reason: null };
}

/**
 * Instrumented dispatch for behavioral tests / isolated harnesses.
 * Counts real invocations; never opens live gates.
 */
export type ExecuteHireHandlerCounters = {
  manualInvocations: number;
  autonomousInvocations: number;
  paidDispatchAttempts: number;
  blockedCount: number;
};

export async function dispatchExecuteHireWithHandlers(input: {
  readonly paymentMode: ExecuteHirePaymentMode;
  readonly capability: ExecuteHireCapability;
  readonly counters: ExecuteHireHandlerCounters;
  readonly manualHandler: () => Promise<{
    readonly paidDispatch: boolean;
    readonly ok: boolean;
    readonly detail?: string;
  }>;
  readonly autonomousHandler: () => Promise<{
    readonly paidDispatch: boolean;
    readonly ok: boolean;
    readonly detail?: string;
  }>;
}): Promise<{
  readonly decision: ExecuteHireRouteDecision;
  readonly paidDispatch: boolean;
  readonly ok: boolean;
  readonly detail?: string;
}> {
  const decision = decideExecuteHireRoute({
    paymentMode: input.paymentMode,
    capability: input.capability,
  });
  if (decision.action === "block") {
    input.counters.blockedCount += 1;
    return {
      decision,
      paidDispatch: false,
      ok: false,
      detail: decision.reason,
    };
  }
  if (decision.action === "invoke_manual") {
    input.counters.manualInvocations += 1;
    const result = await input.manualHandler();
    if (result.paidDispatch) input.counters.paidDispatchAttempts += 1;
    return { decision, ...result };
  }
  input.counters.autonomousInvocations += 1;
  const result = await input.autonomousHandler();
  if (result.paidDispatch) input.counters.paidDispatchAttempts += 1;
  return { decision, ...result };
}

export function createEmptyExecuteHireCounters(): ExecuteHireHandlerCounters {
  return {
    manualInvocations: 0,
    autonomousInvocations: 0,
    paidDispatchAttempts: 0,
    blockedCount: 0,
  };
}
