/**
 * D15.3-D4D-F — Product-facing EIP-3009 session status (no private keys).
 * File-backed under docs/day15/evidence/d153d4df/durable.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  EIP3009_SESSION_PRODUCT_VERSION,
  signerRuntimeLabelFor,
  type DemoFundingStatus,
  type Eip3009SessionProductRecord,
  type Eip3009SessionProductStatus,
  type SignerRuntimeStatus,
} from "./eip3009-session-product-types.ts";
import {
  pinsForChain,
  SEPOLIA_QUICKNODE_PINS,
} from "./mvp-session-pins.ts";

export {
  EIP3009_SESSION_PRODUCT_VERSION,
  signerRuntimeLabelFor,
  type DemoFundingStatus,
  type Eip3009SessionProductRecord,
  type Eip3009SessionProductStatus,
  type SignerRuntimeStatus,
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
    activatedAtUnix: null,
    activationTtlSec: null,
    fundingStatus: "not_funded",
    sessionMode: "offline",
    fundingSource: "none",
    fundingTxHash: null,
    ownerWalletAddress: null,
    oneShotExecutionStatus: "unconfigured",
    settlementResult: null,
    controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC",
    sessionAddress: null,
    realKeyPresent: false,
    signerRuntimeStatus: "not_armed",
    signerRuntimeLabel: signerRuntimeLabelFor("not_armed"),
    demoCustodyNote: null,
    updatedAtIso: new Date(0).toISOString(),
  };
}

const LEGACY_PRODUCT_VERSIONS = new Set([
  "d153d4d-f-eip3009-session-product@1",
  "d153d4d-g1-eip3009-session-product@2",
  EIP3009_SESSION_PRODUCT_VERSION,
]);

export function readEip3009SessionProduct(
  dir?: string,
): Eip3009SessionProductRecord {
  return readEip3009SessionProductFile(sessionProductPath(dir));
}

/** Read one product snapshot. Missing or unreadable files become an empty record. */
export function readEip3009SessionProductFile(
  path: string,
): Eip3009SessionProductRecord {
  if (!existsSync(path)) return emptyRecord();
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<
      Omit<Eip3009SessionProductRecord, "version">
    > & { version?: string };
    const fileVersion = raw.version ?? "";
    // Migrate prior draft files that claimed "active" without an armed signer.
    if (fileVersion && LEGACY_PRODUCT_VERSIONS.has(fileVersion)) {
      const signerRuntimeStatus: SignerRuntimeStatus =
        raw.signerRuntimeStatus === "armed" ||
        raw.signerRuntimeStatus === "disabled"
          ? raw.signerRuntimeStatus
          : "not_armed";
      let status = (raw.status as Eip3009SessionProductStatus | undefined) ??
        "unconfigured";
      if (
        signerRuntimeStatus !== "armed" &&
        (status === "active" ||
          fileVersion === "d153d4d-f-eip3009-session-product@1")
      ) {
        // Draft/QA must not read as a live active armed session.
        status = raw.sessionAddress
          ? "created"
          : raw.sessionId || raw.allowedRecipient
            ? "draft_scope"
            : "unconfigured";
      }
      const fundingStatus: DemoFundingStatus =
        raw.fundingStatus === "funded_confirmed"
          ? "funded_confirmed"
          : "not_funded";
      const sessionMode =
        raw.sessionMode === "live" ? ("live" as const) : ("offline" as const);
      const fundingSource =
        raw.fundingSource === "mock" || raw.fundingSource === "on_chain"
          ? raw.fundingSource
          : fundingStatus === "funded_confirmed"
            ? sessionMode === "live"
              ? ("on_chain" as const)
              : ("mock" as const)
            : ("none" as const);
      return {
        ...emptyRecord(),
        ...raw,
        version: EIP3009_SESSION_PRODUCT_VERSION,
        status,
        fundingStatus,
        sessionMode,
        fundingSource,
        fundingTxHash:
          typeof raw.fundingTxHash === "string" ? raw.fundingTxHash : null,
        ownerWalletAddress:
          typeof raw.ownerWalletAddress === "string" &&
          /^0x[a-fA-F0-9]{40}$/.test(raw.ownerWalletAddress)
            ? (raw.ownerWalletAddress as `0x${string}`)
            : null,
        activatedAtUnix: raw.activatedAtUnix ?? null,
        activationTtlSec:
          typeof (raw as { activationTtlSec?: unknown }).activationTtlSec ===
            "number"
            ? ((raw as { activationTtlSec: number }).activationTtlSec)
            : null,
        expiresAtUnix:
          raw.activatedAtUnix != null ? (raw.expiresAtUnix ?? null) : null,
        oneShotExecutionStatus:
          (raw.oneShotExecutionStatus as Eip3009SessionProductStatus | undefined) ===
            "active" && signerRuntimeStatus !== "armed"
            ? status === "created"
              ? "created"
              : "draft_scope"
            : ((raw.oneShotExecutionStatus as Eip3009SessionProductStatus | undefined) ??
              status),
        realKeyPresent: false,
        signerRuntimeStatus,
        signerRuntimeLabel: signerRuntimeLabelFor(signerRuntimeStatus),
        demoCustodyNote: raw.demoCustodyNote ?? null,
      };
    }
    return emptyRecord();
  } catch {
    return emptyRecord();
  }
}

/** Older product snapshots written beside the current session file. */
export function listArchivedEip3009SessionProducts(
  archiveDir: string,
): Eip3009SessionProductRecord[] {
  if (!existsSync(archiveDir)) return [];
  let names: string[] = [];
  try {
    names = readdirSync(archiveDir);
  } catch {
    return [];
  }
  const out: Eip3009SessionProductRecord[] = [];
  for (const name of names) {
    if (!name.startsWith("eip3009-session-product-") || !name.endsWith(".json")) {
      continue;
    }
    const rec = readEip3009SessionProductFile(join(archiveDir, name));
    if (rec.sessionId) out.push(rec);
  }
  return out;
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
    fundingStatus: patch.fundingStatus ?? current.fundingStatus ?? "not_funded",
    sessionMode: patch.sessionMode ?? current.sessionMode ?? "offline",
    fundingSource: patch.fundingSource ?? current.fundingSource ?? "none",
    fundingTxHash:
      patch.fundingTxHash !== undefined
        ? patch.fundingTxHash
        : (current.fundingTxHash ?? null),
    ownerWalletAddress:
      patch.ownerWalletAddress !== undefined
        ? patch.ownerWalletAddress
        : (current.ownerWalletAddress ?? null),
    activatedAtUnix:
      patch.activatedAtUnix !== undefined
        ? patch.activatedAtUnix
        : current.activatedAtUnix,
    demoCustodyNote:
      patch.demoCustodyNote !== undefined
        ? patch.demoCustodyNote
        : current.demoCustodyNote,
    controlsLabel: "OPERATIONAL_SESSION_CONTROLS_NOT_ERC7710_PERIODIC",
    assetSymbol: "USDC",
    updatedAtIso: new Date().toISOString(),
  };
  const pins =
    pinsForChain(patch.chainId ?? current.chainId) ?? SEPOLIA_QUICKNODE_PINS;
  const lockScope =
    patch.chainId != null ||
    current.sessionId != null ||
    patch.sessionId != null ||
    current.allowedRecipient != null;
  const pinned: Eip3009SessionProductRecord = {
    ...next,
    networkLabel: pins.networkLabel,
    chainId: pins.chainId,
    asset: pins.asset,
    allowedRecipient: lockScope ? pins.recipient : next.allowedRecipient,
    allowedServiceEndpoint: lockScope
      ? pins.endpoint
      : next.allowedServiceEndpoint,
  };
  const path = sessionProductPath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(pinned, null, 2)}\n`);
  renameSync(tmp, path);
  return pinned;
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
      // Draft must NOT start the activation expiry clock.
      expiresAtUnix: null,
      activatedAtUnix: null,
      fundingStatus: "not_funded",
      sessionMode: "offline",
      fundingSource: "none",
      fundingTxHash: null,
      ownerWalletAddress: null,
      oneShotExecutionStatus: "draft_scope",
      settlementResult: null,
      sessionAddress: null,
      signerRuntimeStatus: "not_armed",
      demoCustodyNote: null,
    },
    input?.dir,
  );
}
