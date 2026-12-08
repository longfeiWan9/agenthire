/**
 * D15.3-C1 — Read-only reconfirm of Base Sepolia MetaMask facilitator candidate.
 * Wraps B2 preflight. NO paid requests. /supported ≠ settlement proof.
 */

import {
  probeMetaMaskFacilitatorHosts,
  type FacilitatorHostProbe,
} from "../erc7710-lab/facilitator-preflight.ts";

export type FacilitatorReconfirmResult = {
  readonly mode: "READ_ONLY_PREFLIGHT";
  readonly paidRequests: false;
  readonly settlementProven: false;
  readonly provisionalCandidateId: "base-sepolia-api";
  readonly provisionalEndpoint: string;
  readonly probes: readonly FacilitatorHostProbe[];
  readonly candidate: FacilitatorHostProbe | null;
  readonly recommendation: string;
  readonly findings: readonly string[];
};

export async function reconfirmBaseSepoliaFacilitator(): Promise<FacilitatorReconfirmResult> {
  const report = await probeMetaMaskFacilitatorHosts();
  const probes = report.hosts;
  const candidate =
    probes.find((p) => p.id === "base-sepolia-api") ?? null;
  const findings: string[] = [];
  if (!candidate) {
    findings.push("base-sepolia-api probe missing from result set");
  } else {
    findings.push(
      `Endpoint: ${candidate.baseUrl}`,
      `Reachable: ${candidate.reachable} (HTTP ${candidate.httpStatus ?? "n/a"})`,
      `ERC-7710 advertised: ${candidate.erc7710Present}`,
      `SDK prod signer intersection: ${String(candidate.matchesSdkProd)}`,
      `SDK dev signer intersection: ${String(candidate.matchesSdkDev)}`,
      `Networks seen: ${candidate.networks.join(", ") || "(none)"}`,
      `Facilitator addresses: ${candidate.facilitatorAddresses.join(", ") || "(none)"}`,
      "/supported does NOT prove settlement compatibility",
      "Facilitator endpoint must not change during a financial operation",
      `B2 recommendation: ${report.recommendation}`,
    );
  }
  return {
    mode: "READ_ONLY_PREFLIGHT",
    paidRequests: false,
    settlementProven: false,
    provisionalCandidateId: "base-sepolia-api",
    provisionalEndpoint:
      "https://tx-sentinel-base-sepolia.api.cx.metamask.io/platform/v2/x402",
    probes,
    candidate,
    recommendation: report.recommendation,
    findings,
  };
}
