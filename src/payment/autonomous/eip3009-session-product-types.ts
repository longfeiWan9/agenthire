/**
 * Browser-safe product record types (no node:fs).
 */

import type { SessionState } from "./eip3009-session-signer.ts";

export const EIP3009_SESSION_PRODUCT_VERSION =
  "d153d4d-g2b-eip3009-session-product@3" as const;

export type Eip3009SessionProductStatus =
  | "unconfigured"
  | "draft_scope"
  | "created"
  | SessionState;

export type SignerRuntimeStatus = "not_armed" | "armed" | "disabled";

export type DemoFundingStatus = "not_funded" | "funded_confirmed";

/** Offline mock ledger vs live Base Sepolia funding/activation path. */
export type MvpSessionMode = "offline" | "live";

/** How the session reported funding was established. */
export type MvpFundingSource = "none" | "mock" | "on_chain";

export type Eip3009SessionProductRecord = {
  readonly version: typeof EIP3009_SESSION_PRODUCT_VERSION;
  readonly sessionId: string | null;
  readonly status: Eip3009SessionProductStatus;
  readonly networkLabel: "Base Sepolia" | "Base Mainnet";
  readonly chainId: 84532 | 8453;
  readonly asset: `0x${string}`;
  readonly assetSymbol: "USDC";
  readonly approvedFundingExposureAtomic: string;
  readonly perHireMaximumAtomic: string;
  readonly allowedRecipient: `0x${string}` | null;
  readonly allowedServiceEndpoint: string | null;
  readonly remainingSessionBalanceLabel: string;
  readonly expiresAtUnix: number | null;
  readonly activatedAtUnix: number | null;
  /**
   * Intended activation window in seconds (15/30/45/60 min).
   * Applied when the session is activated — not at create.
   * Null on legacy records → treat as 3600.
   */
  readonly activationTtlSec: number | null;
  readonly fundingStatus: DemoFundingStatus;
  /** Phase A: offline mock vs live MetaMask funding isolation. */
  readonly sessionMode: MvpSessionMode;
  readonly fundingSource: MvpFundingSource;
  readonly fundingTxHash: string | null;
  /** Connected owner wallet that created/bound this session (display only). */
  readonly ownerWalletAddress: `0x${string}` | null;
  readonly oneShotExecutionStatus: Eip3009SessionProductStatus;
  readonly settlementResult: string | null;
  readonly controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC";
  readonly sessionAddress: `0x${string}` | null;
  readonly realKeyPresent: false;
  readonly signerRuntimeStatus: SignerRuntimeStatus;
  readonly signerRuntimeLabel: string;
  readonly demoCustodyNote: string | null;
  readonly updatedAtIso: string;
};

export function signerRuntimeLabelFor(
  status: SignerRuntimeStatus,
): string {
  if (status === "armed") return "signer armed (human-operated isolated process)";
  if (status === "disabled") return "signer disabled";
  return "no signer / not armed";
}
