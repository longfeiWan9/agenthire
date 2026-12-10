/**
 * D15.3-D4D-G2-B — Browser-safe demo lifecycle helpers (no node:fs).
 */

import { getAddress, isAddress } from "viem";
import {
  GATE2_HYBRID_SA,
  GATE2_OWNER_EOA,
} from "./gate2-identities.ts";
import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
  G1_SERVICE_ENDPOINT,
} from "./eip3009-demo-session-constants.ts";
import type {
  DemoFundingStatus,
  Eip3009SessionProductRecord,
  SignerRuntimeStatus,
} from "./eip3009-session-product-types.ts";

export const EIP3009_DEMO_LIFECYCLE_VERSION =
  "d153d4d-g2b-demo-session-lifecycle@1" as const;

export const DEMO_SESSION_ACTIVATION_TTL_SEC = 30 * 60;

export type DemoSessionLifecyclePhase =
  | "unconfigured"
  | "draft_scope"
  | "created"
  | "not_funded"
  | "not_armed"
  | "ready"
  | "disabled"
  | "expired";

export type DemoSessionLifecycleView = {
  readonly version: typeof EIP3009_DEMO_LIFECYCLE_VERSION;
  readonly phase: DemoSessionLifecyclePhase;
  readonly phaseLabel: string;
  readonly fundingStatus: DemoFundingStatus;
  readonly signerRuntimeStatus: SignerRuntimeStatus;
  readonly sessionAddress: `0x${string}` | null;
  readonly expiresAtUnix: number | null;
  readonly expiryStartsAt: "activation_not_creation";
  readonly controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC";
  readonly ready: boolean;
  readonly blockers: readonly string[];
};

export type DemoSessionPolicyBinding = {
  readonly chainId: 84532;
  readonly token: typeof G1_BASE_SEPOLIA_USDC;
  readonly recipient: typeof G1_APPROVED_RECIPIENT;
  readonly serviceEndpoint: typeof G1_SERVICE_ENDPOINT;
  readonly maxFundingAtomic: "1000";
  readonly maxPaymentAtomic: "1000";
  readonly paidAttempts: 1;
  readonly retries: 0;
  readonly fallback: "none";
  readonly autoRefill: false;
  readonly activationTtlSec: typeof DEMO_SESSION_ACTIVATION_TTL_SEC;
  readonly sessionAddress: `0x${string}` | null;
  readonly status: "PREPARED_AWAITING_ADDRESS" | "BOUND_AWAITING_FUNDING_AND_ARM";
};

export function verifyDemoSessionPublicAddress(input: {
  readonly address: string;
}):
  | {
      readonly ok: true;
      readonly address: `0x${string}`;
      readonly checksummed: true;
      readonly notZero: true;
      readonly notOwnerEoa: true;
      readonly notHybridSa: true;
    }
  | { readonly ok: false; readonly reason: string } {
  const raw = input.address.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(raw)) {
    return { ok: false, reason: "invalid_hex_address" };
  }
  if (!isAddress(raw)) {
    return { ok: false, reason: "invalid_checksum_or_address" };
  }
  const address = getAddress(raw);
  if (address === "0x0000000000000000000000000000000000000000") {
    return { ok: false, reason: "zero_address" };
  }
  if (getAddress(GATE2_OWNER_EOA) === address) {
    return { ok: false, reason: "forbidden_owner_eoa" };
  }
  if (getAddress(GATE2_HYBRID_SA) === address) {
    return { ok: false, reason: "forbidden_hybrid_sa" };
  }
  return {
    ok: true,
    address,
    checksummed: true,
    notZero: true,
    notOwnerEoa: true,
    notHybridSa: true,
  };
}

export function deriveDemoSessionLifecycle(
  record: Eip3009SessionProductRecord,
  nowUnix = Math.floor(Date.now() / 1000),
): DemoSessionLifecycleView {
  const fundingStatus: DemoFundingStatus =
    record.fundingStatus === "funded_confirmed"
      ? "funded_confirmed"
      : "not_funded";
  const signer = record.signerRuntimeStatus;
  const blockers: string[] = [];

  if (record.expiresAtUnix != null && nowUnix > record.expiresAtUnix) {
    return {
      version: EIP3009_DEMO_LIFECYCLE_VERSION,
      phase: "expired",
      phaseLabel: "expired (activation TTL)",
      fundingStatus,
      signerRuntimeStatus: signer,
      sessionAddress: record.sessionAddress,
      expiresAtUnix: record.expiresAtUnix,
      expiryStartsAt: "activation_not_creation",
      controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC",
      ready: false,
      blockers: ["session_expired"],
    };
  }

  if (signer === "disabled" || record.status === "disabled") {
    return {
      version: EIP3009_DEMO_LIFECYCLE_VERSION,
      phase: "disabled",
      phaseLabel: "disabled",
      fundingStatus,
      signerRuntimeStatus: signer,
      sessionAddress: record.sessionAddress,
      expiresAtUnix: record.expiresAtUnix,
      expiryStartsAt: "activation_not_creation",
      controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC",
      ready: false,
      blockers: ["signer_or_session_disabled"],
    };
  }

  if (!record.sessionAddress) {
    const phase: DemoSessionLifecyclePhase =
      record.status === "draft_scope" ? "draft_scope" : "unconfigured";
    if (phase === "unconfigured") blockers.push("no_session_address");
    else blockers.push("draft_only_awaiting_public_address");
    return {
      version: EIP3009_DEMO_LIFECYCLE_VERSION,
      phase,
      phaseLabel:
        phase === "draft_scope"
          ? "draft scope (not created — no verified address)"
          : "unconfigured",
      fundingStatus: "not_funded",
      signerRuntimeStatus: "not_armed",
      sessionAddress: null,
      expiresAtUnix: null,
      expiryStartsAt: "activation_not_creation",
      controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC",
      ready: false,
      blockers,
    };
  }

  if (fundingStatus !== "funded_confirmed") blockers.push("not_funded");
  if (signer !== "armed") blockers.push("not_armed");
  if (record.activatedAtUnix == null) blockers.push("not_activated");

  if (blockers.length === 0) {
    return {
      version: EIP3009_DEMO_LIFECYCLE_VERSION,
      phase: "ready",
      phaseLabel: "ready (demo gate conditions met)",
      fundingStatus,
      signerRuntimeStatus: signer,
      sessionAddress: record.sessionAddress,
      expiresAtUnix: record.expiresAtUnix,
      expiryStartsAt: "activation_not_creation",
      controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC",
      ready: true,
      blockers: [],
    };
  }

  let phase: DemoSessionLifecyclePhase = "created";
  let phaseLabel = "created (address verified)";
  if (fundingStatus !== "funded_confirmed") {
    phase = "not_funded";
    phaseLabel = "created · not_funded";
  } else if (signer !== "armed") {
    phase = "not_armed";
    phaseLabel = "created · funded · not_armed";
  }

  return {
    version: EIP3009_DEMO_LIFECYCLE_VERSION,
    phase,
    phaseLabel,
    fundingStatus,
    signerRuntimeStatus: signer,
    sessionAddress: record.sessionAddress,
    expiresAtUnix: record.expiresAtUnix,
    expiryStartsAt: "activation_not_creation",
    controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC",
    ready: false,
    blockers,
  };
}

export function buildDemoSessionPolicyBinding(
  sessionAddress: `0x${string}` | null,
): DemoSessionPolicyBinding {
  return {
    chainId: 84532,
    token: G1_BASE_SEPOLIA_USDC,
    recipient: G1_APPROVED_RECIPIENT,
    serviceEndpoint: G1_SERVICE_ENDPOINT,
    maxFundingAtomic: "1000",
    maxPaymentAtomic: "1000",
    paidAttempts: 1,
    retries: 0,
    fallback: "none",
    autoRefill: false,
    activationTtlSec: DEMO_SESSION_ACTIVATION_TTL_SEC,
    sessionAddress,
    status: sessionAddress
      ? "BOUND_AWAITING_FUNDING_AND_ARM"
      : "PREPARED_AWAITING_ADDRESS",
  };
}
