/**
 * D13.7-C — Successive hire lifecycle helpers (product UI).
 *
 * Separates wallet / conversation / active-hire / completed surfaces.
 * Terminal outcomes leave active payment-review. Offline-safe.
 * NO_LIVE_PAYMENT / NO_AUTO_AUTHORIZE / GATE_CLOSED
 */

export type HireUiSurfacePhase =
  | "idle"
  | "active-review"
  | "completed"
  | "ready-for-another";

export type HireCompletionKind =
  | "offline-fixture"
  | "agent402-live"
  | "live-ui"
  | "scoped-offline";

export type HireCompletionTone = "success" | "warning" | "error";

export type HireCompletionSummary = {
  readonly kind: HireCompletionKind;
  readonly tone: HireCompletionTone;
  readonly title: string;
  readonly agent: string;
  readonly service: string;
  readonly feeLabel: string | null;
  readonly networkLabel: string;
  readonly settlementLabel: string;
  readonly serviceLabel: string;
  readonly explorerUrl: string | null;
  readonly offline: boolean;
  /** True only when the hire clearly succeeded (service + settlement when required). */
  readonly definitiveSuccess: boolean;
  /** True when payment/settlement certainty is incomplete — must not be concealed. */
  readonly uncertainPayment: boolean;
};

export type TerminalOutcomeFlags = {
  readonly offlineOk: boolean;
  readonly offlineKind?: "offline-fixture" | "scoped-offline";
  readonly agent402?: {
    readonly ok: boolean;
    readonly settlementVerified: boolean;
    readonly serviceOk: boolean;
    readonly explorerUrl?: string | null;
    readonly settlementClass?: string | null;
  } | null;
  readonly liveUi?: {
    readonly ok: boolean;
    readonly settlementVerified: boolean;
    readonly explorerUrl?: string | null;
  } | null;
};

/**
 * Derive whether the active hire has reached a terminal product outcome.
 * Payment review must leave the surface when this is true.
 */
export function deriveHireUiSurfacePhase(
  flags: TerminalOutcomeFlags,
): HireUiSurfacePhase {
  if (flags.agent402 || flags.liveUi || flags.offlineOk) {
    return "completed";
  }
  return "active-review";
}

export function shouldShowActivePaymentReview(
  phase: HireUiSurfacePhase,
): boolean {
  // ready-for-another has no active payment surface until a new hire is prepared.
  return phase === "active-review";
}

export function shouldShowHireProposal(phase: HireUiSurfacePhase): boolean {
  // Proposal is part of active hire prep — leave it on terminal completion.
  return phase === "active-review";
}

export function shouldSuppressQuoteExpiryWarning(
  phase: HireUiSurfacePhase,
): boolean {
  return phase === "completed";
}

export function shortenHexAddress(address: string | null | undefined): string {
  if (!address) return "—";
  const trimmed = address.trim();
  if (trimmed.length < 12) return trimmed;
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
}

export function buildHireCompletionSummary(args: {
  readonly flags: TerminalOutcomeFlags;
  readonly agent: string;
  readonly service: string;
  readonly feeLabel?: string | null;
  readonly networkLabel?: string;
  readonly cryptoVerified?: boolean;
  readonly settlementSource?: string | null;
}): HireCompletionSummary | null {
  const { flags } = args;
  const networkLabel = args.networkLabel ?? "—";
  const feeLabel = args.feeLabel ?? null;

  if (flags.agent402) {
    const a = flags.agent402;
    const definitiveSuccess = a.ok === true && a.settlementVerified === true;
    const uncertainPayment = a.ok === true && a.settlementVerified !== true;
    return {
      kind: "agent402-live",
      tone: definitiveSuccess
        ? "success"
        : a.ok
          ? "warning"
          : "error",
      title: definitiveSuccess
        ? "Hire completed"
        : a.ok
          ? "Service completed — settlement unresolved"
          : "Hire failed",
      agent: args.agent,
      service: args.service,
      feeLabel,
      networkLabel,
      settlementLabel: a.settlementVerified
        ? `Verified${a.settlementClass ? ` (${a.settlementClass})` : ""}`
        : a.ok
          ? "Settlement verification unavailable or pending"
          : "Not verified",
      serviceLabel: a.serviceOk
        ? "Service succeeded"
        : a.ok
          ? "Service reported issues"
          : "Service did not complete",
      explorerUrl: a.explorerUrl ?? null,
      offline: false,
      definitiveSuccess,
      uncertainPayment,
    };
  }

  if (flags.liveUi) {
    const l = flags.liveUi;
    const definitiveSuccess = l.ok === true && l.settlementVerified === true;
    const uncertainPayment = l.ok === true && l.settlementVerified !== true;
    return {
      kind: "live-ui",
      tone: definitiveSuccess ? "success" : l.ok ? "warning" : "error",
      title: definitiveSuccess
        ? "Hire completed"
        : l.ok
          ? "Service completed — settlement unresolved"
          : "Hire failed",
      agent: args.agent,
      service: args.service,
      feeLabel,
      networkLabel,
      settlementLabel: l.settlementVerified
        ? "Verified"
        : l.ok
          ? "Settlement verification unavailable or pending"
          : "Not verified",
      serviceLabel: l.ok ? "Service succeeded" : "Service did not complete",
      explorerUrl: l.explorerUrl ?? null,
      offline: false,
      definitiveSuccess,
      uncertainPayment,
    };
  }

  if (flags.offlineOk) {
    const kind =
      flags.offlineKind === "scoped-offline"
        ? "scoped-offline"
        : "offline-fixture";
    return {
      kind,
      tone: "success",
      title: "Offline hire completed",
      agent: args.agent,
      service: args.service,
      feeLabel,
      networkLabel,
      settlementLabel: args.settlementSource
        ? `Offline / ${args.settlementSource}`
        : "Offline / fixture (not a live payment)",
      serviceLabel:
        args.cryptoVerified === true
          ? "Fixture crypto verified"
          : "Offline fixture result",
      explorerUrl: null,
      offline: true,
      definitiveSuccess: true,
      uncertainPayment: false,
    };
  }

  return null;
}

/**
 * Continuity copy after Start Another Hire — keeps conversation, no auto-purchase.
 */
export function startAnotherHireAssistantNote(args?: {
  readonly agentKept?: string | null;
  readonly walletConnected?: boolean;
}): string {
  const parts = [
    "Ready for another hire.",
    "Your conversation history and wallet session stay in place.",
    "Describe what you need next — nothing will be purchased automatically.",
  ];
  if (args?.walletConnected) {
    parts.push("Wallet remains connected; a new quote loads only after you start a new hire review.");
  }
  if (args?.agentKept) {
    parts.push(`Selected agent context retained: ${args.agentKept}.`);
  }
  return parts.join(" ");
}
