/**
 * D15.3-D4D-F — Product-facing EIP-3009 session status (no private keys).
 * File-backed under docs/day15/evidence/d153d4df/durable.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { SessionState } from "./eip3009-session-signer.ts";

export const EIP3009_SESSION_PRODUCT_VERSION =
  "d153d4d-g1-eip3009-session-product@2" as const;

/** Product-facing phase — never implies a live armed signer by itself. */
export type Eip3009SessionProductStatus =
  | "unconfigured"
  | "draft_scope"
  | SessionState;

export type SignerRuntimeStatus = "not_armed" | "armed" | "disabled";

export type Eip3009SessionProductRecord = {
  readonly version: typeof EIP3009_SESSION_PRODUCT_VERSION;
  readonly sessionId: string | null;
  readonly status: Eip3009SessionProductStatus;
  readonly networkLabel: "Base Sepolia";
  readonly chainId: 84532;
  readonly asset: `0x${string}`;
  readonly assetSymbol: "USDC";
  readonly approvedFundingExposureAtomic: string;
  readonly perHireMaximumAtomic: string;
  readonly allowedRecipient: `0x${string}` | null;
  readonly allowedServiceEndpoint: string | null;
  readonly remainingSessionBalanceLabel: string;
  readonly expiresAtUnix: number | null;
  readonly oneShotExecutionStatus: Eip3009SessionProductStatus;
  readonly settlementResult: string | null;
  readonly controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC";
  readonly sessionAddress: `0x${string}` | null;
  /** Always false in product JSON — coding agents never store real keys here. */
  readonly realKeyPresent: false;
  /**
   * Armed only when a human-operated isolated signer process holds the key.
   * Draft/QA fixtures must remain `not_armed`.
   */
  readonly signerRuntimeStatus: SignerRuntimeStatus;
  readonly signerRuntimeLabel: string;
  readonly updatedAtIso: string;
};

function defaultDir(): string {
  return join(process.cwd(), "docs/day15/evidence/d153d4df/durable");
}

export function sessionProductPath(dir?: string): string {
  return join(dir ?? defaultDir(), "eip3009-session-product.json");
}

export function signerRuntimeLabelFor(
  status: SignerRuntimeStatus,
): string {
  if (status === "armed") return "signer armed (human-operated isolated process)";
  if (status === "disabled") return "signer disabled";
  return "no signer / not armed";
}

function emptyRecord(): Eip3009SessionProductRecord {
  return {
    version: EIP3009_SESSION_PRODUCT_VERSION,
    sessionId: null,
    status: "unconfigured",
    networkLabel: "Base Sepolia",
    chainId: 84532,
    asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    assetSymbol: "USDC",
    approvedFundingExposureAtomic: "0",
    perHireMaximumAtomic: "0",
    allowedRecipient: null,
    allowedServiceEndpoint: null,
    remainingSessionBalanceLabel: "Not funded (no public funding this milestone)",
    expiresAtUnix: null,
    oneShotExecutionStatus: "unconfigured",
    settlementResult: null,
    controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC",
    sessionAddress: null,
    realKeyPresent: false,
    signerRuntimeStatus: "not_armed",
    signerRuntimeLabel: signerRuntimeLabelFor("not_armed"),
    updatedAtIso: new Date(0).toISOString(),
  };
}

export function readEip3009SessionProduct(
  dir?: string,
): Eip3009SessionProductRecord {
  const path = sessionProductPath(dir);
  if (!existsSync(path)) return emptyRecord();
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<
      Eip3009SessionProductRecord
    > & { version?: string };
    // Migrate prior draft files that claimed "active" without an armed signer.
    if (
      raw.version === "d153d4d-f-eip3009-session-product@1" ||
      raw.version === EIP3009_SESSION_PRODUCT_VERSION
    ) {
      const signerRuntimeStatus: SignerRuntimeStatus =
        raw.signerRuntimeStatus === "armed" ||
        raw.signerRuntimeStatus === "disabled"
          ? raw.signerRuntimeStatus
          : "not_armed";
      let status = (raw.status as Eip3009SessionProductStatus | undefined) ??
        "unconfigured";
      if (
        signerRuntimeStatus !== "armed" &&
        (status === "active" || raw.version === "d153d4d-f-eip3009-session-product@1")
      ) {
        // Draft/QA must not read as a live active armed session.
        status =
          raw.sessionId || raw.allowedRecipient ? "draft_scope" : "unconfigured";
      }
      return {
        ...emptyRecord(),
        ...raw,
        version: EIP3009_SESSION_PRODUCT_VERSION,
        status,
        oneShotExecutionStatus:
          (raw.oneShotExecutionStatus as Eip3009SessionProductStatus | undefined) ===
            "active" && signerRuntimeStatus !== "armed"
            ? "draft_scope"
            : ((raw.oneShotExecutionStatus as Eip3009SessionProductStatus | undefined) ??
              status),
        realKeyPresent: false,
        signerRuntimeStatus,
        signerRuntimeLabel: signerRuntimeLabelFor(signerRuntimeStatus),
      };
    }
    return emptyRecord();
  } catch {
    return emptyRecord();
  }
}

export function writeEip3009SessionProduct(
  patch: Partial<Eip3009SessionProductRecord>,
  dir?: string,
): Eip3009SessionProductRecord {
  const current = readEip3009SessionProduct(dir);
  const signerRuntimeStatus: SignerRuntimeStatus =
    patch.signerRuntimeStatus ?? current.signerRuntimeStatus ?? "not_armed";
  const next: Eip3009SessionProductRecord = {
    ...current,
    ...patch,
    version: EIP3009_SESSION_PRODUCT_VERSION,
    realKeyPresent: false,
    signerRuntimeStatus,
    signerRuntimeLabel: signerRuntimeLabelFor(signerRuntimeStatus),
    controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC",
    networkLabel: "Base Sepolia",
    chainId: 84532,
    asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    assetSymbol: "USDC",
    updatedAtIso: new Date().toISOString(),
  };
  const path = sessionProductPath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  renameSync(tmp, path);
  return next;
}

/**
 * Draft a product session record for the selected QuickNode accept (0.001 USDC).
 * Does NOT generate keys, fund, or arm a signer.
 */
export function draftSelectedSellerSessionProduct(input?: {
  readonly expiresInSec?: number;
  readonly dir?: string;
}): Eip3009SessionProductRecord {
  const now = Math.floor(Date.now() / 1000);
  return writeEip3009SessionProduct(
    {
      sessionId: `draft_${now.toString(16)}`,
      status: "draft_scope",
      approvedFundingExposureAtomic: "1000",
      perHireMaximumAtomic: "1000",
      allowedRecipient: "0xF46394adDdA95A3d5bCC1124605E3d15D204623C",
      allowedServiceEndpoint: "https://x402.quicknode.com/0g-galileo/",
      remainingSessionBalanceLabel:
        "Not funded — public funding forbidden until separate Gate",
      expiresAtUnix: now + (input?.expiresInSec ?? 1800),
      oneShotExecutionStatus: "draft_scope",
      settlementResult: null,
      sessionAddress: null,
      signerRuntimeStatus: "not_armed",
    },
    input?.dir,
  );
}
