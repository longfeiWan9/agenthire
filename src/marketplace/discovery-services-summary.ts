/**
 * D17.2 — Service summary labels for Discover cards.
 *
 * Counts only when supported by established service mapping / eligibility.
 * Does not treat each endpoint as a distinct service without a mapping.
 * OFFLINE_PURE / NO_PAYMENT
 */

export type DiscoverServiceCounts = {
  readonly knownServices: number | null;
  readonly hireReadyServices: number | null;
};

export type DiscoverServicesPresentation = {
  readonly label: string;
  readonly knownServices: number | null;
  readonly hireReadyServices: number | null;
};

export function presentServicesSummary(
  counts: DiscoverServiceCounts,
): DiscoverServicesPresentation {
  const known = counts.knownServices;
  const ready = counts.hireReadyServices;

  if (known == null && ready == null) {
    return {
      label: "Service information unavailable",
      knownServices: null,
      hireReadyServices: null,
    };
  }

  if (known != null && known <= 0 && (ready == null || ready <= 0)) {
    return {
      label: "View available services",
      knownServices: known,
      hireReadyServices: ready ?? 0,
    };
  }

  if (ready != null && ready > 0 && known != null && known > 0) {
    if (ready === 1 && known === 1) {
      return {
        label: "1 service ready to hire",
        knownServices: known,
        hireReadyServices: ready,
      };
    }
    if (ready === 1) {
      return {
        label: `1 of ${known} services ready to hire`,
        knownServices: known,
        hireReadyServices: ready,
      };
    }
    return {
      label: `${ready} of ${known} services ready to hire`,
      knownServices: known,
      hireReadyServices: ready,
    };
  }

  if (ready != null && ready > 0) {
    return {
      label:
        ready === 1
          ? "1 service ready to hire"
          : `${ready} services ready to hire`,
      knownServices: known,
      hireReadyServices: ready,
    };
  }

  if (known != null && known > 0) {
    return {
      label: known === 1 ? "1 known service" : `${known} known services`,
      knownServices: known,
      hireReadyServices: ready ?? 0,
    };
  }

  return {
    label: "View available services",
    knownServices: known,
    hireReadyServices: ready,
  };
}

/**
 * Derive service counts from advertised-capability summary + hire prep kind.
 * New discovery-only agents without a summary → known=1 when a selected
 * operation label exists, else unavailable. Never invent hire-ready counts.
 */
export function deriveServiceCounts(input: {
  readonly hirePrep:
    | "hire-prep-available"
    | "historical-and-hire-prep"
    | "advertised-only";
  readonly hasSelectedOperationLabel: boolean;
  readonly hirePrepServiceCount?: number | null;
  readonly advertisedSampleCount?: number | null;
  readonly totalCapturedResources?: number | null;
}): DiscoverServiceCounts {
  const hireReady =
    input.hirePrep === "advertised-only"
      ? 0
      : input.hirePrepServiceCount != null
        ? input.hirePrepServiceCount
        : 1;

  if (
    input.hirePrepServiceCount != null ||
    input.advertisedSampleCount != null
  ) {
    const known =
      (input.hirePrepServiceCount ?? 0) + (input.advertisedSampleCount ?? 0);
    return {
      knownServices: known > 0 ? known : input.hasSelectedOperationLabel ? 1 : null,
      hireReadyServices: hireReady,
    };
  }

  // Do not treat totalCapturedX402Resources as hireable service count.
  if (input.hasSelectedOperationLabel) {
    return {
      knownServices: 1,
      hireReadyServices: hireReady,
    };
  }

  return { knownServices: null, hireReadyServices: hireReady };
}
