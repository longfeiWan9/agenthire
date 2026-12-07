/**
 * D14.1-B — Quote provenance enforcement.
 *
 * simulated | historical | fresh-real
 * Only fresh-real is eligible for live signing / paid execution.
 * Simulated and historical MUST NOT be promoted to live.
 *
 * Controlled doubles exercise production orchestration without claiming
 * fresh-real / live payment.
 *
 * GATE_CLOSED / NO_LIVE_SIGNING / NO_LIVE_PAYMENT (default)
 */

export const QUOTE_PROVENANCE_VERSION = "d141b-quote-provenance@1" as const;

export type QuoteProvenance = "simulated" | "historical" | "fresh-real";

export type QuoteAcquisitionSource = "fixture" | "injected" | "network" | "historical";

export class QuoteProvenanceError extends Error {
  readonly code:
    | "PROVENANCE_FORBIDDEN_FOR_LIVE"
    | "PROVENANCE_PROMOTION_FORBIDDEN"
    | "PROVENANCE_UNKNOWN";
  constructor(code: QuoteProvenanceError["code"], message: string) {
    super(message);
    this.name = "QuoteProvenanceError";
    this.code = code;
  }
}

/**
 * Derive provenance from acquisition source. Never invents "fresh-real"
 * from fixtures or historical evidence.
 */
export function deriveQuoteProvenance(
  source: QuoteAcquisitionSource,
): QuoteProvenance {
  switch (source) {
    case "network":
      return "fresh-real";
    case "historical":
      return "historical";
    case "fixture":
    case "injected":
      return "simulated";
    default: {
      const _exhaustive: never = source;
      throw new QuoteProvenanceError(
        "PROVENANCE_UNKNOWN",
        `unknown quote source ${String(_exhaustive)}`,
      );
    }
  }
}

/** Live signing / paid HTTP may proceed only with fresh-real provenance. */
export function isEligibleForLiveExecution(
  provenance: QuoteProvenance,
): boolean {
  return provenance === "fresh-real";
}

/**
 * Server-enforced: refuse live signing/exec for simulated or historical.
 * Controlled-double orchestration must use a separate non-live path.
 */
export function assertEligibleForLiveExecution(
  provenance: QuoteProvenance,
): void {
  if (!isEligibleForLiveExecution(provenance)) {
    throw new QuoteProvenanceError(
      "PROVENANCE_FORBIDDEN_FOR_LIVE",
      `quote provenance=${provenance} cannot authorize live signing/execution — only fresh-real is eligible`,
    );
  }
}

/**
 * Refuse promotion (e.g. labeling a fixture as fresh-real, or treating
 * historical D13.5-B/D13.7-B evidence as a new live quote).
 */
export function assertProvenanceNotPromoted(input: {
  readonly claimed: QuoteProvenance;
  readonly derived: QuoteProvenance;
}): void {
  if (input.claimed !== input.derived) {
    throw new QuoteProvenanceError(
      "PROVENANCE_PROMOTION_FORBIDDEN",
      `claimed provenance=${input.claimed} ≠ derived=${input.derived} — promotion forbidden`,
    );
  }
  if (
    (input.derived === "simulated" || input.derived === "historical") &&
    input.claimed === "fresh-real"
  ) {
    throw new QuoteProvenanceError(
      "PROVENANCE_PROMOTION_FORBIDDEN",
      "simulated/historical cannot become fresh-real",
    );
  }
}

export function provenanceUiLabel(provenance: QuoteProvenance): string {
  switch (provenance) {
    case "fresh-real":
      return "Fresh network unpaid quote";
    case "historical":
      return "Historical quote (not reusable for live)";
    case "simulated":
      return "Simulated / fixture quote (not live)";
  }
}
