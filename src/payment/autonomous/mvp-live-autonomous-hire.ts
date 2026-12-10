/**
 * Live-mode MVP autonomous hire (Base Sepolia EIP-3009 session).
 *
 * Paid x402 POST requires AGENTHIRE_MVP_PAID_X402=YES (separate PO GO).
 * Offline/mocked tests use allowMockedDryRun to exercise the constrained
 * signer + one-shot ledger without contacting a public seller.
 */

import { existsSync, unlinkSync } from "node:fs";
import { getAddress, keccak256, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
  G1_SERVICE_ENDPOINT,
} from "./eip3009-demo-session-constants.ts";
import { createIsolatedSignerService } from "./eip3009-isolated-signer-service.ts";
import {
  markDurableCompleted,
  readDurableLedger,
} from "./eip3009-session-durable-ledger.ts";
import {
  prepareAutonomousEip3009SessionHire,
} from "./eip3009-session-runtime.ts";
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
import { join } from "node:path";
import { mkdirSync, openSync, readFileSync, fchmodSync, closeSync } from "node:fs";

export const MVP_LIVE_HIRE_VERSION = "d153mvp-live-autonomous-hire@1" as const;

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

export type MvpLiveHireResult = {
  readonly version: typeof MVP_LIVE_HIRE_VERSION;
  readonly ok: boolean;
  readonly reason?: string;
  readonly hireId: string;
  readonly livePayment: boolean;
  readonly paidPostSubmitted: boolean;
  readonly mode: "live_paid_blocked" | "mocked_dry_run" | "live_paid";
  readonly txHash: string | null;
  readonly serviceResult: unknown;
  readonly ledgerState: string | null;
  readonly sessionAddress: `0x${string}` | null;
  readonly chargeAmountAtomic: string;
};

/**
 * Live autonomous hire entrypoint used by Hire UI when sessionMode=live.
 * Never retries. Never falls back to offline mock funding.
 */
export async function runMvpLiveAutonomousHire(input?: {
  readonly productDir?: string;
  readonly hireId?: string;
  readonly chargeAmountAtomic?: bigint;
  readonly serviceEndpoint?: string;
  readonly methodLabel?: string;
  /**
   * Test-only: exercise constrained sign + local fixture fulfillment under
   * REAL_SESSION_OPS without AGENTHIRE_MVP_PAID_X402. Production UI omits this.
   */
  readonly allowMockedDryRun?: boolean;
}): Promise<MvpLiveHireResult> {
  const hireId = input?.hireId ?? `mvp-live-hire-${Date.now().toString(36)}`;
  const charge = input?.chargeAmountAtomic ?? 1000n;
  const baseFail = (
    reason: string,
    extra?: Partial<MvpLiveHireResult>,
  ): MvpLiveHireResult => ({
    version: MVP_LIVE_HIRE_VERSION,
    ok: false,
    reason,
    hireId,
    livePayment: false,
    paidPostSubmitted: false,
    mode: "live_paid_blocked",
    txHash: null,
    serviceResult: null,
    ledgerState: null,
    sessionAddress: null,
    chargeAmountAtomic: charge.toString(),
    ...extra,
  });

  if (!realOpsEnabled()) {
    return baseFail(
      "real_ops_required — live hire needs AGENTHIRE_MVP_REAL_SESSION_OPS=YES",
    );
  }

  const root = stateRoot();
  const productDir = mvpProductDir(input?.productDir);
  const record = readEip3009SessionProduct(productDir);
  if (!record.sessionAddress || !record.sessionId) {
    return baseFail("session_not_created");
  }
  if (record.sessionMode !== "live") {
    return baseFail("live_hire_requires_live_session");
  }
  if (record.fundingSource !== "on_chain") {
    return baseFail("live_hire_requires_on_chain_funding");
  }
  if (record.fundingStatus !== "funded_confirmed") {
    return baseFail("not_funded");
  }
  if (record.signerRuntimeStatus !== "armed") {
    return baseFail("session_not_armed");
  }
  if (charge <= 0n || charge > MVP_LIVE_SPEND_CEILING_ATOMIC) {
    return baseFail(
      `charge_outside_live_ceiling:max_${formatUsdcAtomic(MVP_LIVE_SPEND_CEILING_ATOMIC)}_USDC`,
    );
  }
  const budget = BigInt(record.approvedFundingExposureAtomic || "0");
  if (charge > budget) {
    return baseFail(
      `charge_exceeds_session_budget:need_${formatUsdcAtomic(charge)}_cap_${formatUsdcAtomic(budget)}`,
    );
  }

  const paidOk = paidX402Authorized();
  const mocked = input?.allowMockedDryRun === true;
  if (!paidOk && !mocked) {
    // Hard stop before any signing or ledger consume.
    return baseFail(
      "live_paid_x402_requires_separate_po_go — set AGENTHIRE_MVP_PAID_X402=YES only after explicit PO paid-hire GO",
      {
        sessionAddress: getAddress(record.sessionAddress),
        ledgerState:
          readDurableLedger(record.sessionId, runtimeLedgerDir(root))?.state ??
          null,
      },
    );
  }

  const keyPath = keyPathFor(record.sessionAddress, root);
  if (!existsSync(keyPath)) {
    return baseFail("key_missing", {
      sessionAddress: getAddress(record.sessionAddress),
    });
  }
  const pk = readKeyFile(keyPath);
  const account = privateKeyToAccount(pk);
  if (getAddress(account.address) !== getAddress(record.sessionAddress)) {
    return baseFail("key_address_mismatch", {
      sessionAddress: getAddress(record.sessionAddress),
    });
  }

  const ledgerDir = runtimeLedgerDir(root);
  const ledger = readDurableLedger(record.sessionId, ledgerDir);
  if (!ledger || ledger.state !== "active") {
    return baseFail(`ledger_not_active:${ledger?.state ?? "missing"}`, {
      sessionAddress: getAddress(record.sessionAddress),
      ledgerState: ledger?.state ?? null,
    });
  }

  const token = `mvp-live-${keccak256(toHex(Date.now().toString())).slice(0, 18)}`;
  const policy = {
    chainId: 84532 as const,
    token: G1_BASE_SEPOLIA_USDC,
    recipient: G1_APPROVED_RECIPIENT,
    maxAmount: budget,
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
    return baseFail(signerOr.reason, {
      sessionAddress: getAddress(record.sessionAddress),
    });
  }

  // Mocked dry-run path: constrained sign + local fixture (no public seller).
  // Live paid path is intentionally not auto-run here without PAID_X402 + seller
  // integration; that remains a separate PO GO.
  if (mocked && !paidOk) {
    const prepared = await prepareAutonomousEip3009SessionHire({
      sessionId: record.sessionId,
      sessionAddress: record.sessionAddress,
      ledgerDir,
      signer: signerOr as Exclude<typeof signerOr, { ok: false }>,
      useLocalFixtureFulfillment: true,
      quote: {
        endpoint: input?.serviceEndpoint ?? G1_SERVICE_ENDPOINT,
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
          message: "MOCKED_LIVE_PATH_FIXTURE",
          method: input?.methodLabel ?? "eth_blockNumber",
          note: "Offline mock of live hire path — not a paid x402 POST",
        },
      },
    });

    svc.disable("mvp_live_mocked_dry_run_complete", { serviceToken: token });
    try {
      unlinkSync(keyPath);
    } catch {
      /* ignore */
    }

    if (!prepared.ok) {
      writeEip3009SessionProduct(
        {
          signerRuntimeStatus: "disabled",
          oneShotExecutionStatus: "disabled_uncertain",
          status: "disabled_uncertain",
          settlementResult: `Live hire mocked dry-run failed: ${prepared.reason}`,
        },
        productDir,
      );
      return baseFail(prepared.reason, {
        mode: "mocked_dry_run",
        sessionAddress: getAddress(record.sessionAddress),
        ledgerState:
          readDurableLedger(record.sessionId, ledgerDir)?.state ?? null,
      });
    }

    markDurableCompleted(
      record.sessionId,
      prepared.prepared.attemptId,
      ledgerDir,
    );
    const fakeTx = keccak256(toHex(`mvp-live-mock-${hireId}`));
    writeEip3009SessionProduct(
      {
        signerRuntimeStatus: "disabled",
        oneShotExecutionStatus: "completed",
        status: "completed",
        settlementResult: `Mocked live-path settle ${fakeTx} — not a public paid x402`,
        remainingSessionBalanceLabel: "Session complete (mocked live path)",
      },
      productDir,
    );

    return {
      version: MVP_LIVE_HIRE_VERSION,
      ok: true,
      hireId,
      livePayment: false,
      paidPostSubmitted: false,
      mode: "mocked_dry_run",
      txHash: fakeTx,
      serviceResult: prepared.prepared.fixtureResult ?? null,
      ledgerState: "completed",
      sessionAddress: getAddress(record.sessionAddress),
      chargeAmountAtomic: charge.toString(),
    };
  }

  // Paid path authorized by env — still refuse automatic public POST in this
  // module until a dedicated seller client is invoked by a separate GO task.
  // This keeps "implement behind gates" honest without spending funds now.
  return baseFail(
    "live_paid_path_wired_but_public_x402_post_not_invoked — awaiting dedicated paid-hire GO execution",
    {
      mode: "live_paid",
      livePayment: true,
      sessionAddress: getAddress(record.sessionAddress),
      ledgerState: ledger.state,
    },
  );
}
