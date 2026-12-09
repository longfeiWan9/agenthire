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
  "d153d4d-f-eip3009-session-product@1" as const;

export type Eip3009SessionProductRecord = {
  readonly version: typeof EIP3009_SESSION_PRODUCT_VERSION;
  readonly sessionId: string | null;
  readonly status: SessionState | "unconfigured";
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
  readonly oneShotExecutionStatus: SessionState | "unconfigured";
  readonly settlementResult: string | null;
  readonly controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC";
  readonly sessionAddress: `0x${string}` | null;
  readonly realKeyPresent: false;
  readonly updatedAtIso: string;
};

function defaultDir(): string {
  return join(process.cwd(), "docs/day15/evidence/d153d4df/durable");
}

export function sessionProductPath(dir?: string): string {
  return join(dir ?? defaultDir(), "eip3009-session-product.json");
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
    updatedAtIso: new Date(0).toISOString(),
  };
}

export function readEip3009SessionProduct(
  dir?: string,
): Eip3009SessionProductRecord {
  const path = sessionProductPath(dir);
  if (!existsSync(path)) return emptyRecord();
  try {
    const raw = JSON.parse(
      readFileSync(path, "utf8"),
    ) as Eip3009SessionProductRecord;
    if (raw.version !== EIP3009_SESSION_PRODUCT_VERSION) return emptyRecord();
    return { ...raw, realKeyPresent: false };
  } catch {
    return emptyRecord();
  }
}

export function writeEip3009SessionProduct(
  patch: Partial<Eip3009SessionProductRecord>,
  dir?: string,
): Eip3009SessionProductRecord {
  const current = readEip3009SessionProduct(dir);
  const next: Eip3009SessionProductRecord = {
    ...current,
    ...patch,
    version: EIP3009_SESSION_PRODUCT_VERSION,
    realKeyPresent: false,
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
 * Does NOT generate keys or fund.
 */
export function draftSelectedSellerSessionProduct(input?: {
  readonly expiresInSec?: number;
  readonly dir?: string;
}): Eip3009SessionProductRecord {
  const now = Math.floor(Date.now() / 1000);
  return writeEip3009SessionProduct(
    {
      sessionId: `draft_${now.toString(16)}`,
      status: "active",
      approvedFundingExposureAtomic: "1000",
      perHireMaximumAtomic: "1000",
      allowedRecipient: "0xF46394adDdA95A3d5bCC1124605E3d15D204623C",
      allowedServiceEndpoint: "https://x402.quicknode.com/0g-galileo/",
      remainingSessionBalanceLabel:
        "Not funded — public funding forbidden until separate Gate",
      expiresAtUnix: now + (input?.expiresInSec ?? 3600),
      oneShotExecutionStatus: "active",
      settlementResult: null,
      sessionAddress: null,
    },
    input?.dir,
  );
}
