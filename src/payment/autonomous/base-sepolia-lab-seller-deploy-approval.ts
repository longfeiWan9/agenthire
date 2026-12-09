/**
 * D15.3-D4D-B — Separate approval package for public lab seller hosting.
 * NOT AUTHORIZED. Do not deploy from this module.
 */

import {
  BASE_SEPOLIA_LAB_SELLER_LABEL,
  METAMASK_BASE_SEPOLIA_FACILITATOR_HOST,
} from "./base-sepolia-lab-seller-adaptation.ts";
import { GATE2_NETWORK, GATE2_USDC } from "./gate2-identities.ts";

export const LAB_SELLER_DEPLOY_APPROVAL_VERSION =
  "d153d4d-b-lab-seller-deploy-approval@1" as const;

export function buildLabSellerDeployApprovalPackage(): {
  readonly version: typeof LAB_SELLER_DEPLOY_APPROVAL_VERSION;
  readonly authorized: false;
  readonly label: "NOT AUTHORIZED — public seller deploy";
  readonly sellerLabel: typeof BASE_SEPOLIA_LAB_SELLER_LABEL;
  readonly hostingChanges: readonly string[];
  readonly accountIdentity: readonly string[];
  readonly operationalImplications: readonly string[];
  readonly requiredBeforeDeploy: readonly string[];
} {
  return {
    version: LAB_SELLER_DEPLOY_APPROVAL_VERSION,
    authorized: false,
    label: "NOT AUTHORIZED — public seller deploy",
    sellerLabel: BASE_SEPOLIA_LAB_SELLER_LABEL,
    hostingChanges: [
      "Expose HTTPS endpoint serving POST /lab/erc7710/paid-service (or equivalent)",
      "Return HTTP 402 with x402 v2 accepts: exact / eip155:84532 / Circle USDC / erc7710",
      `Pin asset ${GATE2_USDC} and network ${GATE2_NETWORK}`,
      "Pin payTo to PO-attested AgentHire-controlled recipient",
      `Advertise facilitatorAddresses matching MetaMask prod trio; settle via ${METAMASK_BASE_SEPOLIA_FACILITATOR_HOST}`,
      "Fail closed if facilitator verify fails; never fulfill unpaid or ambiguous payments",
      "Persist idempotency keys for Payment header hashes; reject unsafe duplicates",
      "Emit settlement receipt with real Base Sepolia tx hash only after facilitator settle confirms",
      "Label responses as AgentHire-controlled lab seller — not an independent provider",
    ],
    accountIdentity: [
      "payTo: dedicated Base Sepolia EOA (or PO-controlled address) — UNRESOLVED until attestation",
      "Facilitator: MetaMask Base Sepolia prod (not AgentHire-operated)",
      "Seller process: AgentHire-operated HTTP service (host TBD in Gate 3/4 ops)",
      "Must not share keys with owner EOA or session delegate",
    ],
    operationalImplications: [
      "Public endpoint becomes a live payment surface once funded buyers exist",
      "Misconfigured payTo permanently redirects USDC — require dual review of attestation vs 402 body",
      "Facilitator outages fail closed (no free fulfillment)",
      "Logs must not store session-delegate secrets or owner keys",
      "Take seller offline as emergency shutdown step",
    ],
    requiredBeforeDeploy: [
      "PO written approval of THIS deploy package",
      "Pinned lab seller payTo attestation",
      "Pinned facilitator host + redeemer trio reconfirm",
      "Hosting provider + TLS + health URL selected",
      "Idempotency store available",
      "Explicit Gate 3/4 financial gates still separately authorized before any paid attempt",
    ],
  };
}
