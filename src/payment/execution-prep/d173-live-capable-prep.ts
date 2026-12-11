/**
 * D17.3 — Live-capable preparation dispositions (gates closed).
 *
 * A1 note: Adapter `executionMode: "offlineFixtureOnly"` is the registration
 * mode for ALL CapabilityAdapters (including Agent402 / PGA). It does NOT by
 * itself decide unpaid-quote eligibility. Live-capable unpaid prep is a
 * separate ExperimentScope + pathKind wiring concern. Paid Authorize always
 * remains independently gated / fail-closed in this milestone.
 *
 * Distinctions:
 * - implemented offline adapter
 * - implemented live-capable unpaid-prep path
 * - historically verified live paid path (none for QI/SYS84/AK in D17.3)
 */

export const D173_LIVE_CAPABLE_PREP_MODE =
  "D17.3_LIVE_CAPABLE_PREP / NO_LIVE_PAYMENT / NO_SIGNING / GATE_CLOSED" as const;

export type D173LivePrepDisposition =
  | "LIVE-CAPABLE PREPARATION PASS"
  | "OFFLINE INTEGRATED — LIVE PREPARATION BLOCKED"
  | "FAIL";

export type D173CandidateLivePrep = {
  readonly provider: "Quick Intel" | "SYS84" | "AgentKoin";
  readonly pathKind: "quickintel-draft" | "sys84-draft" | "agentkoin-draft";
  readonly disposition: D173LivePrepDisposition;
  readonly offlineAdapter: true;
  readonly liveCapableUnpaidPrep: boolean;
  readonly historicallyVerifiedLivePaid: false;
  readonly paidAuthorizeExecutable: false;
  readonly blockers: readonly string[];
  readonly honesty: string;
};

export const D173_CANDIDATE_LIVE_PREP: readonly D173CandidateLivePrep[] = [
  {
    provider: "Quick Intel",
    pathKind: "quickintel-draft",
    disposition: "LIVE-CAPABLE PREPARATION PASS",
    offlineAdapter: true,
    liveCapableUnpaidPrep: true,
    historicallyVerifiedLivePaid: false,
    paidAuthorizeExecutable: false,
    blockers: [
      "GET vs truncated POST metadata remains a known limitation — AgentHire uses observed unpaid GET",
      "Paid Authorize stays closed (no live payment signatures)",
      "Scan findings are not a safety guarantee",
    ],
    honesty:
      "Ready to hire offline adapter + live-capable unpaid GET quote prep. Not historically verified live paid. Fixture results remain labelled offline.",
  },
  {
    provider: "SYS84",
    pathKind: "sys84-draft",
    disposition: "OFFLINE INTEGRATED — LIVE PREPARATION BLOCKED",
    offlineAdapter: true,
    liveCapableUnpaidPrep: false,
    historicallyVerifiedLivePaid: false,
    paidAuthorizeExecutable: false,
    blockers: [
      "Bazaar/docs advertise POST JSON invoke, but live unpaid POST returns HTTP 405 Method Not Allowed",
      "Unpaid GET returns 402 (quote observable) — invoke method mismatch blocks live-capable wiring",
      "No trading functionality; signal attribution only",
    ],
    honesty:
      "Offline adapter retained (Ready to hire). Live-capable paid/manual prep blocked until invoke method is reconciled. Do not present Authorize as available.",
  },
  {
    provider: "AgentKoin",
    pathKind: "agentkoin-draft",
    disposition: "OFFLINE INTEGRATED — LIVE PREPARATION BLOCKED",
    offlineAdapter: true,
    liveCapableUnpaidPrep: false,
    historicallyVerifiedLivePaid: false,
    paidAuthorizeExecutable: false,
    blockers: [
      "Facilitator identity unverified (d92a preflight)",
      "Paid POST opens escrow job (BOUNDED_SIDE_EFFECTS) — notarization POST not authorized here",
      "Autonomous payment deferred / prohibited",
      "Acknowledgement ≠ verified notarization",
    ],
    honesty:
      "Offline adapter retained (Ready to hire). Live prep blocked: facilitator + escrow side effects. Fixture acknowledgement must not be shown as completed notarization.",
  },
] as const;

export function d173LivePrepForPathKind(
  pathKind: string,
): D173CandidateLivePrep | null {
  return (
    D173_CANDIDATE_LIVE_PREP.find((c) => c.pathKind === pathKind) ?? null
  );
}
