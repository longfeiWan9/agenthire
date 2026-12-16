/**
 * Live-mode MVP autonomous hire (Base Sepolia EIP-3009 session).
 *
 * Paid x402 POST requires AGENTHIRE_MVP_PAID_X402=YES (separate PO GO).
 * Offline/mocked tests inject envelope + seller URL + settlement verifier.
 */

import {
  existsSync,
  unlinkSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
  renameSync,
  fchmodSync,
  closeSync,
} from "node:fs";
import { join } from "node:path";
import { getAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  pinsForChain,
  pinsForServiceEndpoint,
  recordMatchesPins,
} from "./mvp-session-pins.ts";
import { createIsolatedSignerService } from "./eip3009-isolated-signer-service.ts";
import {
  createDurableLedger,
  readDurableLedger,
} from "./eip3009-session-durable-ledger.ts";
import {
  runAutonomousEip3009Hire,
  type HireRunnerResult,
} from "./eip3009-autonomous-hire-runner.ts";
import {
  assertRuntimeStateDirAllowed,
  defaultEip3009RuntimeStateDir,
  ensureRuntimeStateScaffold,
  runtimeLedgerDir,
} from "./eip3009-session-runtime-state.ts";
import {
  readEip3009SessionProduct,
  writeEip3009SessionProduct,
} from "./eip3009-session-product-store.ts";
import {
  formatUsdcAtomic,
  MVP_LIVE_SPEND_CEILING_ATOMIC,
} from "./mvp-session-budget.ts";
import {
  fetchFreshLiveHireQuote,
  type MvpLiveHireQuoteReview,
} from "./mvp-live-hire-quote.ts";
import type { PaymentRequiredEnvelope } from "../x402-buyer/types.ts";
import {
  recordedSessionBalanceAtomic,
  settleSessionBalanceAfterSuccessfulHire,
  type MvpPaymentActivityItem,
} from "./eip3009-mvp-offline-session.ts";
import { DEMO_SESSION_ACTIVATION_TTL_SEC } from "./eip3009-demo-session-lifecycle-core.ts";
import { resolveActivationTtlSec } from "./mvp-session-duration.ts";
import {
  extractSellerJsonRpcResult,
  interpretHireServiceBody,
  toPublicSellerResult,
} from "./mvp-live-seller-result.ts";

export const MVP_LIVE_HIRE_VERSION = "d153mvp-live-autonomous-hire@2" as const;

const inFlightSessions = new Set<string>();

function realOpsEnabled(): boolean {
  return process.env.AGENTHIRE_MVP_REAL_SESSION_OPS === "YES";
}

function paidX402Authorized(): boolean {
  return process.env.AGENTHIRE_MVP_PAID_X402 === "YES";
}

function stateRoot(): string {
  const dir =
    process.env.AGENTHIRE_EIP3009_STATE_DIR?.trim() ||
    defaultEip3009RuntimeStateDir();
  const allow = assertRuntimeStateDirAllowed(dir);
  if (!allow.ok) throw new Error(allow.reason);
  return ensureRuntimeStateScaffold(dir);
}

function mvpProductDir(override?: string): string {
  if (override != null && override.trim() !== "") return override;
  const dir = join(stateRoot(), "product");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function keyPathFor(address: `0x${string}`, root: string): string {
  return join(root, "keys", `session-${address.toLowerCase()}.key`);
}

function readKeyFile(path: string): Hex {
  const fd = openSync(path, "r");
  try {
    fchmodSync(fd, 0o600);
    return readFileSync(path, "utf8").trim() as Hex;
  } finally {
    closeSync(fd);
  }
}

function paymentActivityPath(root: string): string {
  return join(root, "mvp-offline-payment-activity.json");
}

function appendLivePaymentActivity(
  root: string,
  entry: {
    readonly id: string;
    readonly serviceName: string;
    readonly amountAtomic: string;
    readonly settlementStatus: "settled" | "failed" | "uncertain";
    readonly settlementLabel: string;
    readonly txHash: string | null;
    readonly explorerUrl: string | null;
    readonly offlineFixture: boolean;
    readonly sellerResultLabel?: string | null;
    readonly sellerResultHex?: string | null;
    readonly sellerResultDecoded?: string | null;
  },
): void {
  const next: MvpPaymentActivityItem = {
    ...entry,
    amountDisplay: `${formatUsdcAtomic(BigInt(entry.amountAtomic))} USDC`,
    atIso: new Date().toISOString(),
  };
  let current: MvpPaymentActivityItem[] = [];
  const p = paymentActivityPath(root);
  if (existsSync(p)) {
    try {
      const raw = JSON.parse(readFileSync(p, "utf8")) as {
        records?: MvpPaymentActivityItem[];
      };
      current = Array.isArray(raw.records) ? raw.records : [];
    } catch {
      current = [];
    }
  }
  const payload = {
    version: "d153mvp1ux-payment-activity@1",
    records: [next, ...current.filter((r) => r.id !== next.id)].slice(0, 20),
  };
  const tmp = `${p}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`);
  renameSync(tmp, p);
}

export function basescanSepoliaTxUrl(txHash: string): string {
  return `https://sepolia.basescan.org/tx/${txHash}`;
}

export function basescanTxUrl(chainId: number, txHash: string): string {
  const host =
    chainId === 8453 ? "https://basescan.org" : "https://sepolia.basescan.org";
  return `${host}/tx/${txHash}`;
}

export type MvpLiveSellerResultPublic = {
  readonly ok: boolean;
  readonly method?: string;
  readonly resultHex?: string;
  readonly resultDecoded?: string | null;
  readonly displayLabel?: string;
  readonly reason?: string;
};

export type MvpLiveHireResult = {
  readonly version: typeof MVP_LIVE_HIRE_VERSION;
  readonly ok: boolean;
  readonly reason?: string;
  readonly hireId: string;
  readonly livePayment: boolean;
  readonly paidPostSubmitted: boolean;
  readonly mode: "live_paid_blocked" | "mocked_live_paid" | "live_paid";
  readonly txHash: string | null;
  readonly explorerUrl: string | null;
  /** Sanitized seller JSON-RPC result for UI (no nested settle.transaction). */
  readonly sellerResult: MvpLiveSellerResultPublic | null;
  readonly serviceResult: unknown;
  readonly ledgerState: string | null;
  readonly sessionAddress: `0x${string}` | null;
  readonly chargeAmountAtomic: string;
  readonly quote: MvpLiveHireQuoteReview | null;
  /** Runner summary without raw evidence (avoids leak-scan races). */
  readonly runner: HireRunnerResult | null;
};

function baseFail(
  hireId: string,
  charge: bigint,
  reason: string,
  extra?: Partial<MvpLiveHireResult>,
): MvpLiveHireResult {
  return {
    version: MVP_LIVE_HIRE_VERSION,
    ok: false,
    reason,
    hireId,
    livePayment: false,
    paidPostSubmitted: false,
    mode: "live_paid_blocked",
    txHash: null,
    explorerUrl: null,
    sellerResult: null,
    serviceResult: null,
    ledgerState: null,
    sessionAddress: null,
    chargeAmountAtomic: charge.toString(),
    quote: null,
    runner: null,
    ...extra,
  };
}

/**
 * Live autonomous hire entrypoint. Never retries. Never falls back to offline
 * mock funding or manual wallet payment.
 */
export async function runMvpLiveAutonomousHire(input?: {
  readonly productDir?: string;
  readonly hireId?: string;
  readonly chargeAmountAtomic?: bigint;
  readonly serviceEndpoint?: string;
  readonly methodLabel?: string;
  /** Agent402 hire JSON. The 402 quote is fetched with this body before any signature. */
  readonly requestBody?: unknown;
  /** Injected unpaid envelope (offline tests). */
  readonly envelope?: PaymentRequiredEnvelope;
  readonly fetchImpl?: typeof fetch;
  /**
   * Test-only seller URL for mocked live_paid POST. When set with
   * allowMockedLivePaid, exercises the paid runner without public x402.
   */
  readonly mockedSellerUrl?: string;
  readonly allowMockedLivePaid?: boolean;
  /** Injected USDC balance for offline tests (atomic). */
  readonly balanceAtomic?: bigint;
  readonly reader?: import("./mvp-session-usdc-balance.ts").UsdcBalanceReader;
  readonly verifySettlementOnChain?: (txHash: string) => Promise<{
    readonly ok: boolean;
    readonly details: unknown;
  }>;
}): Promise<MvpLiveHireResult> {
  const hireId = input?.hireId ?? `mvp-live-hire-${Date.now().toString(36)}`;
  const charge = input?.chargeAmountAtomic ?? 1000n;

  if (!realOpsEnabled()) {
    return baseFail(
      hireId,
      charge,
      "real_ops_required — live hire needs AGENTHIRE_MVP_REAL_SESSION_OPS=YES",
    );
  }

  const root = stateRoot();
  const productDir = mvpProductDir(input?.productDir);
  const record = readEip3009SessionProduct(productDir);
  if (!record.sessionAddress || !record.sessionId) {
    return baseFail(hireId, charge, "session_not_created");
  }
  const sessionAddress = getAddress(record.sessionAddress);
  const hinted = pinsForServiceEndpoint(input?.serviceEndpoint);
  const sessionPins = pinsForChain(record.chainId);
  if (!sessionPins) {
    return baseFail(hireId, charge, "session_chain_mismatch", {
      sessionAddress,
    });
  }
  if (hinted && !recordMatchesPins(record, hinted)) {
    return baseFail(
      hireId,
      charge,
      record.chainId === 84532 && hinted.chainId === 8453
        ? "The active session is on Base Sepolia."
        : "session_chain_mismatch",
      { sessionAddress },
    );
  }
  const quotePins = hinted ?? sessionPins;
  const quoteEndpoint = hinted
    ? hinted.endpoint
    : (input?.serviceEndpoint ?? sessionPins.endpoint);
  if (record.sessionMode !== "live") {
    return baseFail(hireId, charge, "live_hire_requires_live_session", {
      sessionAddress,
    });
  }
  if (record.fundingSource !== "on_chain") {
    return baseFail(hireId, charge, "live_hire_requires_on_chain_funding", {
      sessionAddress,
    });
  }
  if (record.fundingStatus !== "funded_confirmed") {
    return baseFail(hireId, charge, "not_funded", { sessionAddress });
  }
  if (record.signerRuntimeStatus !== "armed") {
    return baseFail(hireId, charge, "session_not_armed", { sessionAddress });
  }
  const now = Math.floor(Date.now() / 1000);
  if (record.expiresAtUnix != null && record.expiresAtUnix <= now) {
    return baseFail(hireId, charge, "session_expired", { sessionAddress });
  }
  if (charge <= 0n || charge > MVP_LIVE_SPEND_CEILING_ATOMIC) {
    return baseFail(
      hireId,
      charge,
      `charge_outside_live_ceiling:max_${formatUsdcAtomic(MVP_LIVE_SPEND_CEILING_ATOMIC)}_USDC`,
      { sessionAddress },
    );
  }
  const budget = BigInt(record.approvedFundingExposureAtomic || "0");
  if (charge > budget) {
    return baseFail(
      hireId,
      charge,
      `charge_exceeds_session_budget:need_${formatUsdcAtomic(charge)}_cap_${formatUsdcAtomic(budget)}`,
      { sessionAddress },
    );
  }
  const recordedBalance = recordedSessionBalanceAtomic(record.sessionId, root);
  if (recordedBalance > 0n && charge > recordedBalance) {
    return baseFail(
      hireId,
      charge,
      `insufficient_session_balance:need_${formatUsdcAtomic(charge)}_have_${formatUsdcAtomic(recordedBalance)}`,
      { sessionAddress },
    );
  }

  const paidOk = paidX402Authorized();
  const mocked = input?.allowMockedLivePaid === true;
  if (!paidOk && !mocked) {
    return baseFail(
      hireId,
      charge,
      "live_paid_x402_requires_separate_po_go — set AGENTHIRE_MVP_PAID_X402=YES only after explicit PO paid-hire GO",
      {
        sessionAddress,
        ledgerState:
          readDurableLedger(record.sessionId, runtimeLedgerDir(root))?.state ??
          null,
      },
    );
  }

  if (inFlightSessions.has(record.sessionId)) {
    return baseFail(hireId, charge, "duplicate_execute_in_flight", {
      sessionAddress,
    });
  }
  if (
    quotePins.kind === "agent402-mainnet" &&
    input?.envelope == null &&
    input?.requestBody == null
  ) {
    return baseFail(hireId, charge, "hire_json_required", { sessionAddress });
  }

  inFlightSessions.add(record.sessionId);

  try {
    const quote = await fetchFreshLiveHireQuote({
      endpoint: quoteEndpoint,
      method:
        input?.methodLabel ??
        (quotePins.kind === "agent402-mainnet"
          ? "json-validate"
          : "eth_blockNumber"),
      fetchImpl: input?.fetchImpl,
      envelope: input?.envelope,
      pins: quotePins,
      requestBody: input?.requestBody,
    });
    if (!quote.ok) {
      return baseFail(hireId, charge, `quote_refused:${quote.reason}`, {
        sessionAddress,
      });
    }
    const liveQuote: MvpLiveHireQuoteReview = quote;
    if (liveQuote.amountAtomic !== charge.toString()) {
      return baseFail(hireId, charge, "quote_amount_mismatch_session_charge", {
        sessionAddress,
        quote: liveQuote,
      });
    }

    const { readSessionUsdcBalance } = await import(
      "./mvp-session-usdc-balance.ts"
    );
    const observed =
      input?.balanceAtomic != null
        ? {
            balanceAtomic: input.balanceAtomic,
            chainId: record.chainId,
            token: record.asset,
          }
        : await readSessionUsdcBalance({
            address: sessionAddress,
            chainId: record.chainId,
            reader: input?.reader,
          });
    if (observed.chainId !== record.chainId) {
      return baseFail(hireId, charge, "balance_chain_mismatch", {
        sessionAddress,
        quote: liveQuote,
      });
    }
    try {
      if (getAddress(observed.token) !== getAddress(record.asset)) {
        return baseFail(hireId, charge, "balance_asset_mismatch", {
          sessionAddress,
          quote: liveQuote,
        });
      }
    } catch {
      return baseFail(hireId, charge, "balance_asset_mismatch", {
        sessionAddress,
        quote: liveQuote,
      });
    }
    const observedBalance = observed.balanceAtomic;
    if (observedBalance < charge) {
      return baseFail(
        hireId,
        charge,
        `insufficient_on_chain_balance:need_${formatUsdcAtomic(charge)}_have_${formatUsdcAtomic(observedBalance)}`,
        { sessionAddress, quote: liveQuote },
      );
    }

    const keyPath = keyPathFor(sessionAddress, root);
    if (!existsSync(keyPath)) {
      return baseFail(hireId, charge, "key_missing", {
        sessionAddress,
        quote: liveQuote,
      });
    }
    const pk = readKeyFile(keyPath);
    const account = privateKeyToAccount(pk);
    if (getAddress(account.address) !== sessionAddress) {
      return baseFail(hireId, charge, "key_address_mismatch", {
        sessionAddress,
        quote: liveQuote,
      });
    }

    const ledgerDir = runtimeLedgerDir(root);
    const ledger = readDurableLedger(record.sessionId, ledgerDir);
    if (!ledger || ledger.state !== "active") {
      return baseFail(
        hireId,
        charge,
        `ledger_not_active:${ledger?.state ?? "missing"}`,
        { sessionAddress, quote: liveQuote, ledgerState: ledger?.state ?? null },
      );
    }

    const token = `mvp-live-${record.sessionId}`;
    const signingAllowance =
      recordedBalance > 0n && recordedBalance < budget
        ? recordedBalance
        : budget;
    const policy = {
      chainId: quotePins.chainId,
      token: quotePins.asset,
      recipient: quotePins.recipient,
      maxAmount: signingAllowance,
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
      return baseFail(hireId, charge, signerOr.reason, {
        sessionAddress,
        quote: liveQuote,
      });
    }

    const useMocked = mocked && !paidOk;
    const sellerUrl = useMocked ? input?.mockedSellerUrl : quoteEndpoint;
    if (useMocked && !sellerUrl) {
      return baseFail(hireId, charge, "mocked_seller_url_required", {
        sessionAddress,
        quote: liveQuote,
      });
    }

    const runner = await runAutonomousEip3009Hire({
      mode: "live_paid",
      livePaidConfirm: true,
      sessionId: record.sessionId,
      sessionAddress,
      signer: signerOr as Exclude<typeof signerOr, { ok: false }>,
      ledgerDir,
      envelope: liveQuote.envelope,
      sellerUrl,
      pins: quotePins,
      requestBody: input?.requestBody,
      resourceUrl: quotePins.endpoint,
      verifySettlementOnChain:
        input?.verifySettlementOnChain ??
        (async (txHash) => {
          const { verifyLiveHireSettlementOnChain } = await import(
            "./mvp-live-settlement-verify.ts"
          );
          const v = await verifyLiveHireSettlementOnChain({
            txHash,
            sessionAddress,
            expectedAmountAtomic: charge,
            payTo: quotePins.recipient,
            token: quotePins.asset,
            chainId: quotePins.chainId,
          });
          return { ok: v.ok, details: v };
        }),
      disableSigner: async (reason) => {
        svc.disable(reason, { serviceToken: token });
      },
    });

    const txHash = runner.settlement.txHash;
    const explorerUrl =
      txHash && /^0x[a-fA-F0-9]{64}$/.test(txHash)
        ? basescanTxUrl(record.chainId, txHash)
        : null;
    const methodLabel = input?.methodLabel ?? "eth_blockNumber";
    const extracted = extractSellerJsonRpcResult(runner.evidence, methodLabel);
    const sellerResult = toPublicSellerResult(extracted);
    const interpreted = interpretHireServiceBody(runner.evidence);
    const serviceResult = interpreted?.serviceResult ?? sellerResult;
    // Persist durable activity BEFORE any response redaction / secret scan.
    const sellerLabel = interpreted
      ? interpreted.displayLabel
      : extracted.ok === true
        ? extracted.displayLabel
        : null;
    const serviceName =
      quotePins.kind === "agent402-mainnet"
        ? "Agent402 JSON validation"
        : input?.methodLabel
          ? `QuickNode ${input.methodLabel}`
          : "Live autonomous hire";
    const settledLabel =
      record.chainId === 8453
        ? "Settled (Base Mainnet)"
        : "Settled (Base Sepolia)";
    const sellerHex = extracted.ok === true ? extracted.resultHex : null;
    const sellerDecoded =
      extracted.ok === true ? extracted.resultDecoded : null;
    // Public runner for UI: drop nested evidence that may carry settle.transaction.
    const publicRunner: HireRunnerResult = {
      ...runner,
      evidence: {
        sellerResult,
        settlementTxHash: txHash,
        verifiedOnChain: runner.settlement.verifiedOnChain,
      },
    };

    if (!runner.ok) {
      try {
        unlinkSync(keyPath);
      } catch {
        /* ignore */
      }
      writeEip3009SessionProduct(
        {
          signerRuntimeStatus: "disabled",
          oneShotExecutionStatus:
            runner.reason?.includes("uncertain") ||
            runner.ledgerState === "disabled_uncertain"
              ? "disabled_uncertain"
              : "disabled",
          status:
            runner.ledgerState === "disabled_uncertain"
              ? "disabled_uncertain"
              : "disabled",
          settlementResult: `Live hire failed: ${runner.reason}`,
          remainingSessionBalanceLabel: "Session disabled after failed hire",
        },
        productDir,
      );
      appendLivePaymentActivity(root, {
        id: hireId,
        serviceName,
        amountAtomic: charge.toString(),
        settlementStatus: "uncertain",
        settlementLabel: `Failed — ${runner.reason ?? "unknown"} (no retry)`,
        txHash,
        explorerUrl,
        offlineFixture: false,
        sellerResultLabel: sellerLabel,
        sellerResultHex: sellerHex,
        sellerResultDecoded: sellerDecoded,
      });
      return {
        version: MVP_LIVE_HIRE_VERSION,
        ok: false,
        reason: runner.reason,
        hireId,
        livePayment: !useMocked,
        paidPostSubmitted: runner.paidPostSubmitted,
        mode: useMocked ? "mocked_live_paid" : "live_paid",
        txHash,
        explorerUrl,
        sellerResult,
        serviceResult,
        ledgerState: runner.ledgerState,
        sessionAddress,
        chargeAmountAtomic: charge.toString(),
        quote: liveQuote,
        runner: publicRunner,
      };
    }

    const settlementResult = sellerLabel
      ? `Live hire settled ${txHash ?? "unknown"} · ${sellerLabel}`
      : `Live hire settled ${txHash ?? "unknown"}`;
    const settled = settleSessionBalanceAfterSuccessfulHire({
      productDir,
      chargeAtomic: charge,
      settlementResult,
      keyPath,
      attemptId: runner.attemptId,
    });
    appendLivePaymentActivity(root, {
      id: hireId,
      serviceName,
      amountAtomic: charge.toString(),
      settlementStatus: "settled",
      settlementLabel: useMocked
        ? "Settled (mocked live paid path)"
        : settledLabel,
      txHash,
      explorerUrl,
      offlineFixture: false,
      sellerResultLabel: sellerLabel,
      sellerResultHex: sellerHex,
      sellerResultDecoded: sellerDecoded,
    });

    return {
      version: MVP_LIVE_HIRE_VERSION,
      ok: true,
      hireId,
      livePayment: !useMocked,
      paidPostSubmitted: runner.paidPostSubmitted,
      mode: useMocked ? "mocked_live_paid" : "live_paid",
      txHash,
      explorerUrl,
      sellerResult,
      serviceResult,
      ledgerState: settled.keptActive ? "active" : runner.ledgerState,
      sessionAddress,
      chargeAmountAtomic: charge.toString(),
      quote: liveQuote,
      runner: publicRunner,
    };
  } finally {
    inFlightSessions.delete(record.sessionId!);
  }
}

/** Test helper — clear in-flight guards between cases. */
export function resetMvpLiveHireInFlightForTests(): void {
  inFlightSessions.clear();
}

/**
 * Re-arm a live funded session when the key still exists, on-chain balance
 * covers the budget, and the ledger was never consumed. Explicit human action.
 */
export async function rearmMvpLiveFundedSession(input?: {
  readonly productDir?: string;
  readonly balanceAtomic?: bigint;
  readonly reader?: import("./mvp-session-usdc-balance.ts").UsdcBalanceReader;
}): Promise<{
  readonly ok: boolean;
  readonly reason?: string;
  readonly sessionAddress: `0x${string}` | null;
}> {
  if (!realOpsEnabled()) {
    return {
      ok: false,
      reason: "real_ops_required",
      sessionAddress: null,
    };
  }
  const root = stateRoot();
  const productDir = mvpProductDir(input?.productDir);
  const record = readEip3009SessionProduct(productDir);
  if (!record.sessionAddress || !record.sessionId) {
    return { ok: false, reason: "session_not_created", sessionAddress: null };
  }
  const sessionAddress = getAddress(record.sessionAddress);
  if (record.sessionMode !== "live" || record.fundingSource !== "on_chain") {
    return {
      ok: false,
      reason: "rearm_requires_live_on_chain_session",
      sessionAddress,
    };
  }
  if (record.fundingStatus !== "funded_confirmed") {
    return { ok: false, reason: "not_funded", sessionAddress };
  }
  if (record.oneShotExecutionStatus === "completed") {
    return {
      ok: false,
      reason: "one_shot_already_completed — create a new session",
      sessionAddress,
    };
  }
  const keyPath = keyPathFor(sessionAddress, root);
  if (!existsSync(keyPath)) {
    return {
      ok: false,
      reason:
        "session_key_missing — prior Disable/Create new session deleted the key; on-chain USDC on this EOA cannot be spent by the app (no sweep UI)",
      sessionAddress,
    };
  }
  const ledgerDir = runtimeLedgerDir(root);
  const ledger = readDurableLedger(record.sessionId, ledgerDir);
  if (ledger && ledger.attemptId != null) {
    return {
      ok: false,
      reason: "ledger_already_attempted — no re-arm after consume",
      sessionAddress,
    };
  }
  if (
    ledger &&
    (ledger.state === "consumed" ||
      ledger.state === "submitted" ||
      ledger.state === "completed" ||
      ledger.state === "disabled_uncertain")
  ) {
    return {
      ok: false,
      reason: `ledger_not_rearmable:${ledger.state}`,
      sessionAddress,
    };
  }

  const { readSessionUsdcBalance } = await import("./mvp-session-usdc-balance.ts");
  const budget = BigInt(record.approvedFundingExposureAtomic || "0");
  const observed =
    input?.balanceAtomic != null
      ? input.balanceAtomic
      : (
          await readSessionUsdcBalance({
            address: sessionAddress,
            chainId: record.chainId,
            reader: input?.reader,
          })
        ).balanceAtomic;
  if (observed < budget) {
    return {
      ok: false,
      reason: `on_chain_balance_below_budget:need_${formatUsdcAtomic(budget)}_have_${formatUsdcAtomic(observed)}`,
      sessionAddress,
    };
  }

  const now = Math.floor(Date.now() / 1000);
  const expiresAtUnix = now + resolveActivationTtlSec(record.activationTtlSec);
  const pins = pinsForChain(record.chainId);
  if (!pins) {
    return { ok: false, reason: "session_chain_mismatch", sessionAddress };
  }
  const policy = {
    chainId: pins.chainId,
    token: pins.asset,
    recipient: pins.recipient,
    maxAmount: budget,
    expiresAtUnix,
    oneShot: true as const,
  };
  createDurableLedger({
    sessionId: record.sessionId,
    policy,
    sessionAddress,
    dir: ledgerDir,
    note: "MVP live re-arm one-shot ledger",
  });
  writeEip3009SessionProduct(
    {
      signerRuntimeStatus: "armed",
      activatedAtUnix: now,
      expiresAtUnix,
      status: "created",
      oneShotExecutionStatus: "created",
      settlementResult: null,
      remainingSessionBalanceLabel: `On-chain funded — ${formatUsdcAtomic(observed)} USDC (${pins.networkLabel})`,
    },
    productDir,
  );
  return { ok: true, sessionAddress };
}
