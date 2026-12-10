/**
 * D15.3-D4D-G1 — Unsigned session policy package for the selected QuickNode offer.
 * Throwaway credentials only in tests. No real keys / funding / signing.
 */

import { getAddress } from "viem";
import type { SessionPolicy } from "./eip3009-session-signer.ts";
import {
  createDurableLedger,
  policyFromDurable,
  readDurableLedger,
  type DurableLedgerRecord,
} from "./eip3009-session-durable-ledger.ts";
import {
  draftSelectedSellerSessionProduct,
  readEip3009SessionProduct,
  type Eip3009SessionProductRecord,
} from "./eip3009-session-product-store.ts";

export const EIP3009_G1_POLICY_PACKAGE_VERSION =
  "d153d4d-g1-unsigned-session-policy@1" as const;

export {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
  G1_MAX_AMOUNT_ATOMIC,
  G1_SERVICE_ENDPOINT,
} from "./eip3009-demo-session-constants.ts";
import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
  G1_MAX_AMOUNT_ATOMIC,
  G1_SERVICE_ENDPOINT,
} from "./eip3009-demo-session-constants.ts";

export type UnsignedSessionPolicyPackage = {
  readonly version: typeof EIP3009_G1_POLICY_PACKAGE_VERSION;
  readonly status: "UNSIGNED_NOT_AUTHORIZED";
  readonly chainId: 84532;
  readonly network: "eip155:84532";
  readonly token: typeof G1_BASE_SEPOLIA_USDC;
  readonly recipient: typeof G1_APPROVED_RECIPIENT;
  readonly serviceEndpoint: typeof G1_SERVICE_ENDPOINT;
  readonly maxAmountAtomic: "1000";
  readonly maxAmountUsdc: "0.001";
  readonly paidAttempts: 1;
  readonly retries: 0;
  readonly fallback: "none";
  readonly autoRefill: false;
  readonly oneShot: true;
  readonly expiresInSecRecommended: 1800;
  readonly disableAfterCompletionOrUncertainty: true;
  readonly controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC";
  readonly signerRuntimeExpectedUntilArmed: "no signer / not armed";
};

export function buildUnsignedSessionPolicyPackage(
  expiresInSec = 1800,
): UnsignedSessionPolicyPackage {
  void expiresInSec;
  return {
    version: EIP3009_G1_POLICY_PACKAGE_VERSION,
    status: "UNSIGNED_NOT_AUTHORIZED",
    chainId: 84532,
    network: "eip155:84532",
    token: G1_BASE_SEPOLIA_USDC,
    recipient: G1_APPROVED_RECIPIENT,
    serviceEndpoint: G1_SERVICE_ENDPOINT,
    maxAmountAtomic: "1000",
    maxAmountUsdc: "0.001",
    paidAttempts: 1,
    retries: 0,
    fallback: "none",
    autoRefill: false,
    oneShot: true,
    expiresInSecRecommended: 1800,
    disableAfterCompletionOrUncertainty: true,
    controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC",
    signerRuntimeExpectedUntilArmed: "no signer / not armed",
  };
}

export function sessionPolicyFromPackage(
  pkg: UnsignedSessionPolicyPackage,
  nowUnix = Math.floor(Date.now() / 1000),
): SessionPolicy {
  return {
    chainId: pkg.chainId,
    token: pkg.token,
    recipient: pkg.recipient,
    maxAmount: G1_MAX_AMOUNT_ATOMIC,
    expiresAtUnix: nowUnix + pkg.expiresInSecRecommended,
    oneShot: true,
  };
}

export function persistUnsignedPolicyForThrowawayTest(input: {
  readonly sessionId: string;
  readonly ledgerDir: string;
  readonly productDir: string;
  readonly expiresInSec?: number;
}): {
  readonly pkg: UnsignedSessionPolicyPackage;
  readonly ledger: DurableLedgerRecord;
  readonly product: Eip3009SessionProductRecord;
  readonly policy: SessionPolicy;
} {
  const pkg = buildUnsignedSessionPolicyPackage(input.expiresInSec ?? 1800);
  const policy = sessionPolicyFromPackage(pkg);
  const ledger = createDurableLedger({
    sessionId: input.sessionId,
    policy,
    sessionAddress: null,
    dir: input.ledgerDir,
    note: "G1 unsigned policy persistence test — throwaway only",
  });
  const product = draftSelectedSellerSessionProduct({
    expiresInSec: input.expiresInSec ?? 1800,
    dir: input.productDir,
  });
  return { pkg, ledger, product, policy };
}

export function assertPersistedPolicyMatchesPackage(input: {
  readonly sessionId: string;
  readonly ledgerDir: string;
  readonly productDir: string;
  readonly pkg: UnsignedSessionPolicyPackage;
}): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const ledger = readDurableLedger(input.sessionId, input.ledgerDir);
  if (!ledger) return { ok: false, reason: "ledger_missing" };
  const policy = policyFromDurable(ledger);
  if (policy.chainId !== 84532) return { ok: false, reason: "chain" };
  if (getAddress(policy.token) !== getAddress(input.pkg.token)) {
    return { ok: false, reason: "token" };
  }
  if (getAddress(policy.recipient) !== getAddress(input.pkg.recipient)) {
    return { ok: false, reason: "recipient" };
  }
  if (policy.maxAmount !== 1000n) return { ok: false, reason: "amount" };
  if (!policy.oneShot) return { ok: false, reason: "oneShot" };

  const product = readEip3009SessionProduct(input.productDir);
  if (product.signerRuntimeStatus !== "not_armed") {
    return { ok: false, reason: "signer_must_not_be_armed_from_draft" };
  }
  if (product.signerRuntimeLabel !== "no signer / not armed") {
    return { ok: false, reason: "signer_label" };
  }
  // After the not_armed checks above, an "active" product status would still be wrong
  // for a draft/preflight package (must not read as live/armed).
  if (product.status === "active") {
    return { ok: false, reason: "draft_must_not_read_as_active_armed" };
  }
  if (product.realKeyPresent !== false) {
    return { ok: false, reason: "realKeyPresent" };
  }
  return { ok: true };
}
