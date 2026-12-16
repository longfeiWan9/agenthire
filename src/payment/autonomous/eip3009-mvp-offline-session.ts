/**
 * Day-1 MVP — UI-native EIP-3009 session lifecycle (OFFLINE / throwaway default).
 *
 * - Keys stored only under runtime state dir OUTSIDE the repo (0600).
 * - Public product store never holds private keys.
 * - Real/live ops require AGENTHIRE_MVP_REAL_SESSION_OPS=YES (default off).
 * - Mock funding / fixture hire only in offline mode.
 */

import {
  chmodSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  writeSync,
  fsyncSync,
  closeSync,
  fchmodSync,
} from "node:fs";
import { join } from "node:path";
import { getAddress, type Hex, keccak256, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
  G1_SERVICE_ENDPOINT,
} from "./eip3009-demo-session-constants.ts";
import {
  AGENT402_MAINNET_PINS,
  pinsForChain,
  SEPOLIA_QUICKNODE_PINS,
} from "./mvp-session-pins.ts";
import {
  assertPositiveBudgetAtomic,
  formatUsdcAtomic,
  MVP_DEFAULT_BUDGET_ATOMIC,
  MVP_LIVE_SPEND_CEILING_ATOMIC,
} from "./mvp-session-budget.ts";
import {
  DEMO_SESSION_ACTIVATION_TTL_SEC,
  deriveDemoSessionLifecycle,
} from "./eip3009-demo-session-lifecycle-core.ts";
import {
  MVP_DEFAULT_DURATION_MINUTES,
  parseDurationMinutes,
  resolveActivationTtlSec,
} from "./mvp-session-duration.ts";
import {
  createDurableLedger,
  consumeDurableLedger,
  disableDurableLedger,
  markDurableCompleted,
  markDurableUncertainAndDisable,
  readDurableLedger,
  reopenDurableLedgerForRemainingBudget,
} from "./eip3009-session-durable-ledger.ts";
import {
  createIsolatedSignerService,
} from "./eip3009-isolated-signer-service.ts";
import {
  assertRuntimeStateDirAllowed,
  defaultEip3009RuntimeStateDir,
  ensureRuntimeStateScaffold,
  runtimeLedgerDir,
} from "./eip3009-session-runtime-state.ts";
import {
  listArchivedEip3009SessionProducts,
  readEip3009SessionProduct,
  writeEip3009SessionProduct,
  type Eip3009SessionProductRecord,
} from "./eip3009-session-product-store.ts";
import { prepareAutonomousEip3009SessionHire } from "./eip3009-session-runtime.ts";

export const EIP3009_MVP_OFFLINE_VERSION =
  "d153mvp1-offline-session@1" as const;

export type MvpPaymentActivityItem = {
  readonly id: string;
  readonly serviceName: string;
  readonly amountAtomic: string;
  readonly amountDisplay: string;
  readonly atIso: string;
  readonly settlementStatus: "settled" | "failed" | "uncertain";
  readonly settlementLabel: string;
  readonly txHash: string | null;
  readonly explorerUrl: string | null;
  /** True for offline fixture hires; false for live Base Sepolia settlements. */
  readonly offlineFixture: boolean;
  /** Seller JSON-RPC display (e.g. eth_blockNumber hex + decoded). */
  readonly sellerResultLabel?: string | null;
  readonly sellerResultHex?: string | null;
  readonly sellerResultDecoded?: string | null;
};

export type MvpPublicSessionView = {
  readonly version: typeof EIP3009_MVP_OFFLINE_VERSION;
  /** True when sessionMode is offline (simulated funding/balances). */
  readonly offline: boolean;
  readonly realOpsEnabled: false | true;
  readonly record: Eip3009SessionProductRecord;
  readonly lifecyclePhase: string;
  readonly lifecycleLabel: string;
  readonly ready: boolean;
  readonly blockers: readonly string[];
  /** Mock ledger balance (offline) or last verified on-chain atomic balance (live). */
  readonly mockBalanceAtomic: string;
  readonly onChainBalanceAtomic: string | null;
  readonly fundingLabel: string;
  readonly controlsNote: "OPERATIONAL_NOT_CONTRACT_ENFORCED";
  readonly secrets: "never_included";
  readonly paymentActivity: readonly MvpPaymentActivityItem[];
  /**
   * Older sessions plus the current record once it is completed, expired,
   * or revoked. The still-active session is omitted. Newest first.
   */
  readonly sessionHistory: readonly Eip3009SessionProductRecord[];
};

function realOpsEnabled(): boolean {
  return process.env.AGENTHIRE_MVP_REAL_SESSION_OPS === "YES";
}

function stateRoot(): string {
  const dir =
    process.env.AGENTHIRE_EIP3009_STATE_DIR?.trim() ||
    defaultEip3009RuntimeStateDir();
  const allow = assertRuntimeStateDirAllowed(dir);
  if (!allow.ok) throw new Error(allow.reason);
  return ensureRuntimeStateScaffold(dir);
}

/** Product JSON lives under the isolated runtime state dir (never docs/). */
function mvpProductDir(override?: string): string {
  if (override != null && override.trim() !== "") return override;
  const dir = join(stateRoot(), "product");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function keysDir(root: string): string {
  const d = join(root, "keys");
  mkdirSync(d, { recursive: true });
  return d;
}

function keyPathFor(address: `0x${string}`, root: string): string {
  return join(keysDir(root), `session-${address.toLowerCase()}.key`);
}

function mockBalancePath(root: string, sessionId: string): string {
  const d = join(root, "balances");
  mkdirSync(d, { recursive: true });
  return join(d, `mock-${sessionId}.json`);
}

/** Legacy global mock balance (pre session-scoped) — never reuse across sessions. */
function legacyGlobalMockBalancePath(root: string): string {
  return join(root, "mvp-offline-mock-balance.json");
}

function paymentActivityPath(root: string): string {
  return join(root, "mvp-offline-payment-activity.json");
}

function formatUsdcAtomicDisplay(atomic: string): string {
  try {
    const v = BigInt(atomic);
    const whole = v / 1_000_000n;
    const frac = (v % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
    return frac ? `${whole}.${frac}` : whole.toString();
  } catch {
    return atomic;
  }
}

function dedupePaymentActivityById(
  records: readonly MvpPaymentActivityItem[],
): MvpPaymentActivityItem[] {
  // Keep first occurrence (callers prepend newest). Drop later duplicates so
  // React lists never see two children with the same activity id.
  const seen = new Set<string>();
  const out: MvpPaymentActivityItem[] = [];
  for (const row of records) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
  }
  return out;
}

function readPaymentActivity(root: string): MvpPaymentActivityItem[] {
  const p = paymentActivityPath(root);
  if (!existsSync(p)) return [];
  try {
    const raw = JSON.parse(readFileSync(p, "utf8")) as {
      records?: MvpPaymentActivityItem[];
    };
    const records = Array.isArray(raw.records) ? raw.records : [];
    return dedupePaymentActivityById(records).slice(0, 20);
  } catch {
    return [];
  }
}

function appendPaymentActivity(
  root: string,
  entry: Omit<MvpPaymentActivityItem, "id" | "amountDisplay" | "offlineFixture"> & {
    readonly id?: string;
    readonly offlineFixture?: boolean;
  },
): void {
  const next: MvpPaymentActivityItem = {
    id: entry.id ?? `pay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    serviceName: entry.serviceName,
    amountAtomic: entry.amountAtomic,
    amountDisplay: `${formatUsdcAtomicDisplay(entry.amountAtomic)} USDC`,
    atIso: entry.atIso,
    settlementStatus: entry.settlementStatus,
    settlementLabel: entry.settlementLabel,
    txHash: entry.txHash,
    explorerUrl: entry.explorerUrl,
    offlineFixture: entry.offlineFixture !== false,
  };
  // Drop any prior row with the same id before prepend (source-level dedupe).
  const current = readPaymentActivity(root).filter((r) => r.id !== next.id);
  const payload = {
    version: "d153mvp1ux-payment-activity@1",
    records: dedupePaymentActivityById([next, ...current]).slice(0, 20),
  };
  const tmp = `${paymentActivityPath(root)}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`);
  renameSync(tmp, paymentActivityPath(root));
}

function writeKeyExclusive(path: string, key: Hex): void {
  let fd: number | null = null;
  try {
    fd = openSync(path, "wx", 0o600);
    try {
      fchmodSync(fd, 0o600);
    } catch {
      /* best-effort */
    }
    const buf = Buffer.from(`${key}\n`, "utf8");
    writeSync(fd, buf, 0, buf.length, 0);
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    chmodSync(path, 0o600);
  } catch (e) {
    if (fd != null) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
    try {
      if (existsSync(path)) unlinkSync(path);
    } catch {
      /* ignore */
    }
    throw e;
  }
}

function readKeyFile(path: string): Hex {
  const raw = readFileSync(path, "utf8").trim();
  const key = (raw.startsWith("0x") ? raw : `0x${raw}`) as Hex;
  return key;
}

function readMockBalance(root: string, sessionId: string | null): bigint {
  if (!sessionId) return 0n;
  // Never read the legacy global file for a new session — it caused stale
  // 1.250 USDC balances to appear on replacement sessions.
  try {
    if (existsSync(legacyGlobalMockBalancePath(root))) {
      unlinkSync(legacyGlobalMockBalancePath(root));
    }
  } catch {
    /* ignore */
  }
  const p = mockBalancePath(root, sessionId);
  if (!existsSync(p)) return 0n;
  try {
    const j = JSON.parse(readFileSync(p, "utf8")) as {
      atomic?: string;
      sessionId?: string;
    };
    if (j.sessionId && j.sessionId !== sessionId) return 0n;
    return BigInt(j.atomic ?? "0");
  } catch {
    return 0n;
  }
}

export function recordedSessionBalanceAtomic(
  sessionId: string | null,
  root?: string,
): bigint {
  return readMockBalance(root ?? stateRoot(), sessionId);
}

/**
 * A settled hire spends only its charge. When USDC and time remain, the same
 * session stays armed until the original expiresAtUnix. The key is removed
 * only when the remaining balance is zero.
 */
export function settleSessionBalanceAfterSuccessfulHire(input: {
  readonly productDir?: string;
  readonly chargeAtomic: bigint;
  readonly settlementResult: string;
  readonly keyPath: string;
  readonly attemptId: string | null;
}): { readonly keptActive: boolean; readonly remainingAtomic: string } {
  const root = stateRoot();
  const productDir = mvpProductDir(input.productDir);
  const record = readEip3009SessionProduct(productDir);
  const sessionId = record.sessionId;
  const current = sessionId ? readMockBalance(root, sessionId) : 0n;
  const remaining =
    current > input.chargeAtomic ? current - input.chargeAtomic : 0n;
  const now = Math.floor(Date.now() / 1000);
  const withinWindow =
    record.expiresAtUnix == null || record.expiresAtUnix > now;
  if (remaining > 0n && withinWindow && sessionId && input.attemptId) {
    writeMockBalance(root, sessionId, remaining);
    const reopened = reopenDurableLedgerForRemainingBudget(
      sessionId,
      input.attemptId,
      remaining,
      runtimeLedgerDir(root),
    );
    if (reopened?.state === "active") {
      writeEip3009SessionProduct(
        {
          signerRuntimeStatus: "armed",
          oneShotExecutionStatus: "created",
          status: "created",
          settlementResult: input.settlementResult,
          remainingSessionBalanceLabel: `${formatUsdcAtomic(remaining)} USDC left`,
        },
        productDir,
      );
      return { keptActive: true, remainingAtomic: remaining.toString() };
    }
  }
  if (sessionId) writeMockBalance(root, sessionId, 0n);
  try {
    unlinkSync(input.keyPath);
  } catch {
    /* ignore */
  }
  writeEip3009SessionProduct(
    {
      signerRuntimeStatus: "disabled",
      oneShotExecutionStatus: "completed",
      status: "completed",
      settlementResult: input.settlementResult,
      remainingSessionBalanceLabel: "Session complete — one-shot spent",
    },
    productDir,
  );
  return { keptActive: false, remainingAtomic: "0" };
}

function writeMockBalance(
  root: string,
  sessionId: string,
  atomic: bigint,
): void {
  const path = mockBalancePath(root, sessionId);
  const tmp = `${path}.tmp`;
  writeFileSync(
    tmp,
    `${JSON.stringify({
      sessionId,
      atomic: atomic.toString(),
      updatedAtIso: new Date().toISOString(),
      label: "OFFLINE_MOCK_BALANCE_NOT_ONCHAIN",
      scopedToSession: true,
    })}\n`,
  );
  renameSync(tmp, path);
  // Drop legacy global file so it cannot resurrect after restarts.
  try {
    if (existsSync(legacyGlobalMockBalancePath(root))) {
      unlinkSync(legacyGlobalMockBalancePath(root));
    }
  } catch {
    /* ignore */
  }
}

function sessionBudgetAtomic(record: {
  readonly approvedFundingExposureAtomic: string;
}): bigint {
  const budget = BigInt(record.approvedFundingExposureAtomic || "0");
  assertPositiveBudgetAtomic(budget);
  return budget;
}

function assertNoSecretsInPayload(value: unknown): void {
  const text = JSON.stringify(value);
  if (/privateKey|BEGIN ([A-Z ]+)?PRIVATE|serviceToken["']?\s*:/.test(text)) {
    throw new Error("secret_leak_guard: refusing to return key-like material");
  }
  // Reject unlabeled 64-byte hex blobs that are not public tx/settlement fields.
  // x402 settle uses `transaction` for the public Basescan hash — allow it.
  const re = /"([^"]+)"\s*:\s*"(0x[a-fA-F0-9]{64})"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) != null) {
    const key = m[1]!.toLowerCase();
    if (
      key.includes("tx") ||
      key.includes("hash") ||
      key.includes("receipt") ||
      key === "nonce" ||
      key === "transaction" ||
      key.endsWith("transaction")
    ) {
      continue;
    }
    throw new Error(`secret_leak_guard: unexpected_64byte_hex_field:${m[1]}`);
  }
}

function historySortMillis(record: Eip3009SessionProductRecord): number {
  const parsed = Date.parse(record.updatedAtIso);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  if (record.activatedAtUnix) return record.activatedAtUnix * 1000;
  if (record.expiresAtUnix) return record.expiresAtUnix * 1000;
  return 0;
}

/** Current record belongs in history only after it is no longer the active session. */
function currentRecordIsHistory(
  record: Eip3009SessionProductRecord,
  lifecyclePhase: string,
): boolean {
  if (!record.sessionId) return false;
  if (record.status === "completed") return true;
  if (lifecyclePhase === "expired") return true;
  if (
    record.status === "disabled" ||
    record.status === "disabled_uncertain" ||
    lifecyclePhase === "disabled"
  ) {
    return true;
  }
  return false;
}

function buildSessionHistory(
  record: Eip3009SessionProductRecord,
  lifecyclePhase: string,
): Eip3009SessionProductRecord[] {
  const byId = new Map<string, Eip3009SessionProductRecord>();
  const archived = listArchivedEip3009SessionProducts(
    join(stateRoot(), "product", "archive"),
  );
  for (const row of archived) {
    if (row.sessionId) byId.set(row.sessionId, row);
  }
  if (record.sessionId && !currentRecordIsHistory(record, lifecyclePhase)) {
    byId.delete(record.sessionId);
  } else if (record.sessionId && currentRecordIsHistory(record, lifecyclePhase)) {
    byId.set(record.sessionId, record);
  }
  return [...byId.values()].sort(
    (a, b) => historySortMillis(b) - historySortMillis(a),
  );
}

export function getMvpPublicSessionView(
  productDir?: string,
): MvpPublicSessionView {
  const root = stateRoot();
  const record = readEip3009SessionProduct(mvpProductDir(productDir));
  const life = deriveDemoSessionLifecycle(record);
  const mockBal = readMockBalance(root, record.sessionId);
  const offline = record.sessionMode !== "live";
  const onChainBalanceAtomic =
    !offline && record.fundingSource === "on_chain"
      ? mockBal.toString()
      : null;
  const view: MvpPublicSessionView = {
    version: EIP3009_MVP_OFFLINE_VERSION,
    offline,
    realOpsEnabled: realOpsEnabled(),
    record,
    lifecyclePhase: life.phase,
    lifecycleLabel: life.phaseLabel,
    ready: life.ready,
    blockers: life.blockers,
    mockBalanceAtomic: mockBal.toString(),
    onChainBalanceAtomic,
    fundingLabel:
      record.fundingStatus === "funded_confirmed"
        ? record.fundingSource === "on_chain"
          ? `On-chain USDC balance ${formatUsdcAtomic(mockBal)} (${record.networkLabel})`
          : `Offline mock balance ${formatUsdcAtomic(mockBal)} USDC (SIMULATED, not on-chain)`
        : offline
          ? "Not funded — use SIMULATED mock transfer or MetaMask (live ops gated)"
          : `Not funded — transfer exact USDC via MetaMask on ${record.networkLabel}`,
    controlsNote: "OPERATIONAL_NOT_CONTRACT_ENFORCED",
    secrets: "never_included",
    paymentActivity: readPaymentActivity(root),
    sessionHistory: buildSessionHistory(record, life.phase),
  };
  assertNoSecretsInPayload(view);
  return view;
}

/**
 * Create / enable a one-shot offline session. Refuses silent replace of an
 * active/armed/funded session unless forceDisableFirst.
 */
function createDedicatedSession(input: {
  readonly productDir?: string;
  readonly forceDisableFirst?: boolean;
  readonly budgetAtomic?: bigint;
  /** Activation window seconds (15/30/45/60 min). Defaults to 3600. */
  readonly activationTtlSec?: number;
  readonly sessionMode: "offline" | "live";
  readonly ownerWalletAddress?: `0x${string}` | null;
  readonly custodyNote: string;
  readonly network?: "eip155:8453" | "eip155:84532";
}): MvpPublicSessionView {
  const root = stateRoot();
  const productDir = mvpProductDir(input.productDir);
  const current = readEip3009SessionProduct(productDir);
  const life = deriveDemoSessionLifecycle(current);
  const terminal =
    life.phase === "disabled" ||
    life.phase === "expired" ||
    current.status === "completed" ||
    current.status === "disabled" ||
    current.status === "disabled_uncertain";
  if (current.sessionAddress && !terminal && !input.forceDisableFirst) {
    throw new Error(
      "session_exists_disable_first — refuse silent session replacement",
    );
  }
  if (current.sessionId && (input.forceDisableFirst || terminal)) {
    // Explicit human replace: archive spent/disabled product before overwrite.
    try {
      const archiveDir = join(stateRoot(), "product", "archive");
      mkdirSync(archiveDir, { recursive: true });
      const snap = readEip3009SessionProduct(productDir);
      if (snap.sessionId) {
        const archivePath = join(
          archiveDir,
          `eip3009-session-product-${snap.sessionId}.json`,
        );
        writeFileSync(archivePath, `${JSON.stringify(snap, null, 2)}\n`);
      }
    } catch {
      /* archive best-effort; create still proceeds after explicit replace */
    }
  }
  if (input.forceDisableFirst && current.sessionId) {
    disableMvpOfflineSession({ productDir, reason: "replaced_by_operator" });
  }

  const pk = generatePrivateKey();
  const account = privateKeyToAccount(pk);
  const address = getAddress(account.address);
  const path = keyPathFor(address, root);
  writeKeyExclusive(path, pk);

  const budget = input.budgetAtomic ?? MVP_DEFAULT_BUDGET_ATOMIC;
  assertPositiveBudgetAtomic(budget);
  const durationParsed = parseDurationMinutes(
    input.activationTtlSec != null
      ? Math.floor(input.activationTtlSec / 60)
      : MVP_DEFAULT_DURATION_MINUTES,
  );
  if (!durationParsed.ok) {
    throw new Error(durationParsed.reason);
  }
  const activationTtlSec = durationParsed.seconds;
  if (
    input.sessionMode === "live" &&
    budget > MVP_LIVE_SPEND_CEILING_ATOMIC
  ) {
    throw new Error(
      `live_budget_exceeds_approved_ceiling:${formatUsdcAtomic(MVP_LIVE_SPEND_CEILING_ATOMIC)}_USDC`,
    );
  }
  const sessionId = `mvp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  writeMockBalance(root, sessionId, 0n);
  const pins =
    input.network === "eip155:8453"
      ? AGENT402_MAINNET_PINS
      : SEPOLIA_QUICKNODE_PINS;
  const owner =
    input.ownerWalletAddress &&
    /^0x[a-fA-F0-9]{40}$/.test(input.ownerWalletAddress)
      ? getAddress(input.ownerWalletAddress)
      : null;
  writeEip3009SessionProduct(
    {
      sessionId,
      status: "created",
      sessionAddress: address,
      approvedFundingExposureAtomic: budget.toString(),
      perHireMaximumAtomic: budget.toString(),
      chainId: pins.chainId,
      allowedRecipient: pins.recipient,
      allowedServiceEndpoint: pins.endpoint,
      remainingSessionBalanceLabel: `Not funded — awaiting ${formatUsdcAtomic(budget)} USDC transfer`,
      expiresAtUnix: null,
      activatedAtUnix: null,
      activationTtlSec,
      fundingStatus: "not_funded",
      sessionMode: input.sessionMode,
      fundingSource: "none",
      fundingTxHash: null,
      ownerWalletAddress: owner,
      oneShotExecutionStatus: "created",
      settlementResult: null,
      signerRuntimeStatus: "not_armed",
      demoCustodyNote: input.custodyNote,
    },
    productDir,
  );

  return getMvpPublicSessionView(productDir);
}

export function enableMvpOfflineAutonomousSession(input?: {
  readonly productDir?: string;
  readonly forceDisableFirst?: boolean;
  readonly budgetAtomic?: bigint;
  readonly ownerWalletAddress?: `0x${string}` | null;
  readonly activationTtlSec?: number;
}): MvpPublicSessionView {
  if (realOpsEnabled()) {
    throw new Error(
      "real_ops_active — Day 1 offline path refuses AGENTHIRE_MVP_REAL_SESSION_OPS=YES",
    );
  }
  return createDedicatedSession({
    productDir: input?.productDir,
    forceDisableFirst: input?.forceDisableFirst,
    budgetAtomic: input?.budgetAtomic,
    activationTtlSec: input?.activationTtlSec,
    ownerWalletAddress: input?.ownerWalletAddress,
    sessionMode: "offline",
    custodyNote:
      "Offline demo: throwaway key in local runtime storage (0600). Never returned to browser/LLM. Operational limits only — not contract-enforced. SIMULATED funding only.",
  });
}

/**
 * Live / production-gated session create. Requires AGENTHIRE_MVP_REAL_SESSION_OPS=YES.
 * Generates a dedicated throwaway EOA in the runtime state dir (0600); private key
 * never returned to the browser/LLM. Budget capped at live ceiling (0.01 USDC).
 */
export function enableMvpLiveAutonomousSession(input?: {
  readonly productDir?: string;
  readonly forceDisableFirst?: boolean;
  readonly budgetAtomic?: bigint;
  readonly ownerWalletAddress?: `0x${string}` | null;
  readonly activationTtlSec?: number;
  readonly network?: "eip155:8453" | "eip155:84532";
}): MvpPublicSessionView {
  if (!realOpsEnabled()) {
    throw new Error(
      "real_ops_required — set AGENTHIRE_MVP_REAL_SESSION_OPS=YES for live session create",
    );
  }
  return createDedicatedSession({
    productDir: input?.productDir,
    forceDisableFirst: input?.forceDisableFirst,
    budgetAtomic: input?.budgetAtomic ?? MVP_LIVE_SPEND_CEILING_ATOMIC,
    activationTtlSec: input?.activationTtlSec,
    ownerWalletAddress: input?.ownerWalletAddress,
    sessionMode: "live",
    network: input?.network,
    custodyNote:
      input?.network === "eip155:8453"
        ? "Live browser funding path: throwaway session key in runtime storage (0600). Never returned to browser/LLM. Fund only via a MetaMask USDC transfer on Base Mainnet. A Base Sepolia balance does not fund this session. Mock funding refused."
        : "Live browser funding path: throwaway session key in runtime storage (0600). Never returned to browser/LLM. Fund only via MetaMask USDC transfer on Base Sepolia. Mock funding refused.",
  });
}

/** Offline mock MetaMask USDC transfer — no approve, no live chain. */
export function mockFundMvpOfflineSession(input?: {
  readonly productDir?: string;
  readonly amountAtomic?: bigint;
  readonly expectedChainId?: number;
}): MvpPublicSessionView {
  if (realOpsEnabled()) {
    throw new Error("real_ops_active — offline mock fund refused");
  }
  if (input?.expectedChainId != null && input.expectedChainId !== 84532) {
    throw new Error("wrong_network — switch to Base Sepolia (84532)");
  }
  const root = stateRoot();
  const productDir = mvpProductDir(input?.productDir);
  const record = readEip3009SessionProduct(productDir);
  if (!record.sessionAddress) {
    throw new Error("no_session_address");
  }
  if (record.sessionMode === "live") {
    throw new Error(
      "mock_fund_refused_for_live_session — use MetaMask on-chain funding only",
    );
  }
  if (record.signerRuntimeStatus === "disabled") {
    throw new Error("session_disabled");
  }
  const expected = sessionBudgetAtomic(record);
  const amount = input?.amountAtomic ?? expected;
  assertPositiveBudgetAtomic(amount);
  if (amount !== expected) {
    throw new Error(
      `amount_must_match_session_budget:${formatUsdcAtomic(expected)}_USDC`,
    );
  }
  writeMockBalance(root, record.sessionId!, amount);
  writeEip3009SessionProduct(
    {
      fundingStatus: "funded_confirmed",
      fundingSource: "mock",
      fundingTxHash: null,
      remainingSessionBalanceLabel: `Offline mock funded — ${formatUsdcAtomic(amount)} USDC (SIMULATED, not on-chain)`,
      settlementResult: null,
    },
    productDir,
  );
  return getMvpPublicSessionView(productDir);
}

/**
 * Confirm MetaMask USDC funding after a submitted transfer.
 * Reads (or injects) the session address on-chain balance and marks funded
 * only when balance >= approved budget. Never treats mock funding as live.
 */
export async function confirmMvpOnChainFunding(input: {
  readonly productDir?: string;
  readonly txHash: string;
  readonly expectedSessionAddress: `0x${string}`;
  /** Optional injected balance for offline unit/browser mocks — never invents explorer receipts. */
  readonly balanceAtomic?: bigint;
  readonly reader?: import("./mvp-session-usdc-balance.ts").UsdcBalanceReader;
}): Promise<MvpPublicSessionView> {
  const { readSessionUsdcBalance } = await import(
    "./mvp-session-usdc-balance.ts"
  );
  const root = stateRoot();
  const productDir = mvpProductDir(input.productDir);
  const record = readEip3009SessionProduct(productDir);
  if (!record.sessionAddress || !record.sessionId) {
    throw new Error("session_not_created");
  }
  if (
    getAddress(record.sessionAddress) !==
    getAddress(input.expectedSessionAddress)
  ) {
    throw new Error("wrong_session_address");
  }
  if (record.signerRuntimeStatus === "disabled") {
    throw new Error("session_disabled");
  }
  if (!input.txHash || !/^0x[a-fA-F0-9]{64}$/.test(input.txHash)) {
    throw new Error("invalid_funding_tx_hash");
  }
  const budget = sessionBudgetAtomic(record);
  if (record.sessionMode === "live" && budget > MVP_LIVE_SPEND_CEILING_ATOMIC) {
    throw new Error(
      `live_budget_exceeds_approved_ceiling:${formatUsdcAtomic(MVP_LIVE_SPEND_CEILING_ATOMIC)}_USDC`,
    );
  }
  const observed =
    input.balanceAtomic != null
      ? input.balanceAtomic
      : (
          await readSessionUsdcBalance({
            address: record.sessionAddress,
            chainId: record.chainId,
            reader: input.reader,
          })
        ).balanceAtomic;
  if (observed < budget) {
    throw new Error(
      `on_chain_balance_below_budget:need_${formatUsdcAtomic(budget)}_have_${formatUsdcAtomic(observed)}`,
    );
  }
  writeMockBalance(root, record.sessionId, observed);
  writeEip3009SessionProduct(
    {
      fundingStatus: "funded_confirmed",
      fundingSource: "on_chain",
      fundingTxHash: input.txHash,
      remainingSessionBalanceLabel: `On-chain funded — ${formatUsdcAtomic(observed)} USDC (${record.networkLabel})`,
      settlementResult: null,
    },
    productDir,
  );
  return getMvpPublicSessionView(productDir);
}

/** Activate / arm constrained signer after funding is confirmed. */
export function activateMvpOfflineSession(input?: {
  readonly productDir?: string;
}): MvpPublicSessionView {
  const root = stateRoot();
  const productDir = mvpProductDir(input?.productDir);
  const record = readEip3009SessionProduct(productDir);
  if (!record.sessionAddress || !record.sessionId) {
    throw new Error("session_not_created");
  }
  if (record.sessionMode === "live" && !realOpsEnabled()) {
    throw new Error(
      "real_ops_required — live session activate needs AGENTHIRE_MVP_REAL_SESSION_OPS=YES",
    );
  }
  if (record.sessionMode !== "live" && realOpsEnabled()) {
    throw new Error("real_ops_active — offline activate refused");
  }
  if (record.fundingStatus !== "funded_confirmed") {
    throw new Error("not_funded");
  }
  // Mock funding must never activate a live session.
  if (record.sessionMode === "live" && record.fundingSource !== "on_chain") {
    throw new Error(
      "live_session_requires_on_chain_funding — mock funding cannot activate live sessions",
    );
  }
  if (record.signerRuntimeStatus === "armed") {
    throw new Error("already_armed");
  }
  if (record.signerRuntimeStatus === "disabled") {
    throw new Error("session_disabled");
  }
  const budget = sessionBudgetAtomic(record);
  const bal = readMockBalance(root, record.sessionId);
  if (bal < budget) {
    throw new Error(
      `insufficient_budget:need_${formatUsdcAtomic(budget)}_USDC_have_${formatUsdcAtomic(bal)}`,
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const expiresAtUnix = now + resolveActivationTtlSec(record.activationTtlSec);
  const pins = pinsForChain(record.chainId) ?? SEPOLIA_QUICKNODE_PINS;
  const policy = {
    chainId: pins.chainId,
    token: pins.asset,
    recipient: pins.recipient,
    maxAmount: budget,
    expiresAtUnix,
    oneShot: true as const,
  };
  const ledgerDir = runtimeLedgerDir(root);
  const existing = readDurableLedger(record.sessionId, ledgerDir);
  if (existing && existing.state !== "active" && existing.state !== "expired") {
    throw new Error(`ledger_not_reusable:${existing.state}`);
  }
  createDurableLedger({
    sessionId: record.sessionId,
    policy,
    sessionAddress: record.sessionAddress,
    dir: ledgerDir,
    note: "MVP Day-1 offline one-shot ledger",
  });

  writeEip3009SessionProduct(
    {
      signerRuntimeStatus: "armed",
      activatedAtUnix: now,
      expiresAtUnix,
      status: "created",
      oneShotExecutionStatus: "created",
    },
    productDir,
  );
  return getMvpPublicSessionView(productDir);
}

export type MvpOfflineHireResult = {
  readonly ok: boolean;
  readonly reason?: string;
  readonly hireId: string;
  readonly livePayment: false;
  readonly offlineFixture: true;
  readonly txHash: string | null;
  readonly serviceResult: unknown;
  readonly ledgerState: string | null;
  readonly view: MvpPublicSessionView;
};

/** One-shot offline fixture hire — consumes ledger, signs with throwaway key, disables. */
export async function runMvpOfflineFixtureHire(input?: {
  readonly productDir?: string;
  readonly hireId?: string;
  /** Service charge in atomic USDC (defaults to session budget). Activity uses this. */
  readonly chargeAmountAtomic?: bigint;
  readonly simulateFailure?: "insufficient" | "expired" | "uncertain" | "payment_fail";
}): Promise<MvpOfflineHireResult> {
  if (realOpsEnabled()) {
    throw new Error("real_ops_active — offline hire refused");
  }
  const root = stateRoot();
  const productDir = mvpProductDir(input?.productDir);
  const hireId = input?.hireId ?? `mvp-hire-${Date.now().toString(36)}`;
  const record = readEip3009SessionProduct(productDir);
  const life = deriveDemoSessionLifecycle(record);
  const failBase = (): MvpOfflineHireResult => ({
    ok: false,
    hireId,
    livePayment: false,
    offlineFixture: true,
    txHash: null,
    serviceResult: null,
    ledgerState: record.sessionId
      ? readDurableLedger(record.sessionId, runtimeLedgerDir(root))?.state ??
        null
      : null,
    view: getMvpPublicSessionView(productDir),
  });

  const budget = (() => {
    try {
      return sessionBudgetAtomic(record);
    } catch {
      return MVP_DEFAULT_BUDGET_ATOMIC;
    }
  })();
  const charge =
    input?.chargeAmountAtomic != null && input.chargeAmountAtomic > 0n
      ? input.chargeAmountAtomic
      : budget;
  if (charge > budget) {
    return {
      ...failBase(),
      reason: `charge_exceeds_session_budget:need_${formatUsdcAtomic(charge)}_cap_${formatUsdcAtomic(budget)}`,
    };
  }
  if (input?.simulateFailure === "insufficient") {
    return {
      ...failBase(),
      reason: `insufficient_budget:need_${formatUsdcAtomic(charge)}_USDC`,
    };
  }
  if (!life.ready || record.signerRuntimeStatus !== "armed") {
    return {
      ...failBase(),
      reason: life.blockers[0] ?? "session_not_ready",
    };
  }
  const mockBal = readMockBalance(root, record.sessionId);
  if (mockBal < charge) {
    return {
      ...failBase(),
      reason: `insufficient_budget:need_${formatUsdcAtomic(charge)}_USDC_have_${formatUsdcAtomic(mockBal)}`,
    };
  }
  if (input?.simulateFailure === "expired") {
    writeEip3009SessionProduct(
      {
        expiresAtUnix: Math.floor(Date.now() / 1000) - 10,
        signerRuntimeStatus: "disabled",
      },
      productDir,
    );
    if (record.sessionId) {
      disableDurableLedger(record.sessionId, runtimeLedgerDir(root));
    }
    return { ...failBase(), reason: "session_expired" };
  }

  const keyPath = keyPathFor(record.sessionAddress!, root);
  if (!existsSync(keyPath)) {
    return { ...failBase(), reason: "key_missing" };
  }
  const pk = readKeyFile(keyPath);
  const account = privateKeyToAccount(pk);
  if (getAddress(account.address) !== getAddress(record.sessionAddress!)) {
    return { ...failBase(), reason: "key_address_mismatch" };
  }

  const ledgerDir = runtimeLedgerDir(root);
  const ledger = readDurableLedger(record.sessionId!, ledgerDir);
  if (!ledger || ledger.state !== "active") {
    return {
      ...failBase(),
      reason: `ledger_not_active:${ledger?.state ?? "missing"}`,
      ledgerState: ledger?.state ?? null,
    };
  }

  if (input?.simulateFailure === "payment_fail" || input?.simulateFailure === "uncertain") {
    const consumed = consumeDurableLedger(record.sessionId!, ledgerDir);
    if (consumed.ok) {
      markDurableUncertainAndDisable(
        record.sessionId!,
        consumed.record.attemptId!,
        ledgerDir,
      );
    }
    writeEip3009SessionProduct(
      {
        signerRuntimeStatus: "disabled",
        oneShotExecutionStatus: "disabled_uncertain",
        status: "disabled_uncertain",
        settlementResult: `Offline simulated ${input.simulateFailure}`,
      },
      productDir,
    );
    try {
      unlinkSync(keyPath);
    } catch {
      /* ignore */
    }
    writeMockBalance(root, record.sessionId!, 0n);
    return {
      ...failBase(),
      reason:
        input.simulateFailure === "uncertain"
          ? "uncertain_outcome"
          : "payment_failure",
      ledgerState: "disabled_uncertain",
      view: getMvpPublicSessionView(productDir),
    };
  }

  const token = `mvp-offline-${keccak256(toHex(Date.now().toString())).slice(0, 18)}`;
  const policy = {
    chainId: 84532 as const,
    token: G1_BASE_SEPOLIA_USDC,
    recipient: G1_APPROVED_RECIPIENT,
    maxAmount: mockBal < budget ? mockBal : budget,
    expiresAtUnix: record.expiresAtUnix!,
    oneShot: true as const,
  };
  const svc = createIsolatedSignerService({
    privateKey: pk,
    serviceToken: token,
    policy,
    getAttemptId: () =>
      readDurableLedger(record.sessionId!, ledgerDir)?.attemptId ?? null,
    requireConsumedAttempt: () =>
      readDurableLedger(record.sessionId!, ledgerDir)?.state === "consumed",
  });
  const signerOr = svc.asConstrainedSigner({ serviceToken: token });
  if ("ok" in signerOr && signerOr.ok === false) {
    return { ...failBase(), reason: signerOr.reason };
  }

  const prepared = await prepareAutonomousEip3009SessionHire({
    sessionId: record.sessionId!,
    sessionAddress: record.sessionAddress!,
    ledgerDir,
    signer: signerOr as Exclude<typeof signerOr, { ok: false }>,
    useLocalFixtureFulfillment: true,
    quote: {
      endpoint: G1_SERVICE_ENDPOINT,
      x402Version: 2,
      scheme: "exact",
      network: "eip155:84532",
      chainId: 84532,
      token: G1_BASE_SEPOLIA_USDC,
      recipient: G1_APPROVED_RECIPIENT,
      amount: charge,
      extraName: "USDC",
      extraVersion: "2",
      validBeforeUnix: Math.floor(Date.now() / 1000) + 300,
      fixtureResult: {
        ok: true,
        message: "LOCAL_FIXTURE_SERVICE_RESULT",
        note: "Day-1 offline fixture — not independent seller fulfillment",
      },
    },
  });

  svc.disable("mvp_offline_complete", { serviceToken: token });

  if (!prepared.ok) {
    try {
      unlinkSync(keyPath);
    } catch {
      /* ignore */
    }
    writeMockBalance(root, record.sessionId!, 0n);
    writeEip3009SessionProduct(
      {
        signerRuntimeStatus: "disabled",
        oneShotExecutionStatus: "disabled_uncertain",
        status: "disabled_uncertain",
        settlementResult: `Offline hire failed: ${prepared.reason}`,
        remainingSessionBalanceLabel: "Residual mock balance 0 (session disabled)",
      },
      productDir,
    );
    return {
      ...failBase(),
      reason: prepared.reason,
      ledgerState:
        readDurableLedger(record.sessionId!, ledgerDir)?.state ?? null,
      view: getMvpPublicSessionView(productDir),
    };
  }

  markDurableCompleted(
    record.sessionId!,
    prepared.prepared.attemptId,
    ledgerDir,
  );
  const fakeTx = keccak256(toHex(`mvp-offline-settle-${hireId}`));
  const settled = settleSessionBalanceAfterSuccessfulHire({
    productDir,
    chargeAtomic: charge,
    settlementResult: `Offline fixture settle ${fakeTx} — operational demo, not public chain`,
    keyPath,
    attemptId: prepared.prepared.attemptId,
  });
  appendPaymentActivity(root, {
    id: hireId,
    serviceName: "Offline fixture hire",
    // Activity amount = service charge (quote), not the full session budget.
    amountAtomic: charge.toString(),
    atIso: new Date().toISOString(),
    settlementStatus: "settled",
    settlementLabel: "Settled (offline fixture)",
    txHash: fakeTx,
    // Offline fixture hashes are not on Base Sepolia explorers — keep null.
    explorerUrl: null,
  });

  const result: MvpOfflineHireResult = {
    ok: true,
    hireId,
    livePayment: false,
    offlineFixture: true,
    txHash: fakeTx,
    serviceResult: prepared.prepared.fixtureResult ?? null,
    ledgerState: settled.keptActive ? "active" : "completed",
    view: getMvpPublicSessionView(productDir),
  };
  assertNoSecretsInPayload(result);
  return result;
}

export function disableMvpOfflineSession(input?: {
  readonly productDir?: string;
  readonly reason?: string;
}): MvpPublicSessionView {
  const root = stateRoot();
  const productDir = mvpProductDir(input?.productDir);
  const record = readEip3009SessionProduct(productDir);
  const priorBalance = readMockBalance(root, record.sessionId);
  const liveFundedResidual =
    record.sessionMode === "live" &&
    record.fundingSource === "on_chain" &&
    record.fundingStatus === "funded_confirmed" &&
    record.oneShotExecutionStatus !== "completed" &&
    priorBalance > 0n;
  if (record.sessionId) {
    disableDurableLedger(record.sessionId, runtimeLedgerDir(root));
  }
  if (record.sessionAddress) {
    const kp = keyPathFor(record.sessionAddress, root);
    try {
      if (existsSync(kp)) unlinkSync(kp);
    } catch {
      /* ignore */
    }
  }
  if (record.sessionId) writeMockBalance(root, record.sessionId, 0n);
  const residualLabel = liveFundedResidual
    ? `Session disabled — residual ${formatUsdcAtomic(priorBalance)} USDC may remain on ${record.sessionAddress ?? "session wallet"} (no sweep; key wiped)`
    : record.sessionMode === "live"
      ? "Session disabled — product balance cleared (check on-chain wallet if funds were unused)"
      : "Session disabled — residual mock 0";
  writeEip3009SessionProduct(
    {
      signerRuntimeStatus: "disabled",
      oneShotExecutionStatus: "disabled",
      status: "disabled",
      settlementResult: liveFundedResidual
        ? `Disabled: ${input?.reason ?? "operator_disable"} · residual ${formatUsdcAtomic(priorBalance)} USDC on-chain (no sweep)`
        : `Disabled: ${input?.reason ?? "operator_disable"}`,
      remainingSessionBalanceLabel: residualLabel,
    },
    productDir,
  );
  return getMvpPublicSessionView(productDir);
}
