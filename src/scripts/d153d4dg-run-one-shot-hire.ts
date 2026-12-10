#!/usr/bin/env node
/**
 * D15.3-D4D-G — Single-attempt hire runner (prepared in Phase 1).
 *
 * Phase 1: default mode is dry_run_fixture (throwaway / local only).
 * Phase 2 live paid requires ALL of:
 *   AGENTHIRE_CONFIRM_LIVE_PAID_X402=YES
 *   AGENTHIRE_EIP3009_SIGNER_TOKEN_FILE (0600)
 *   AGENTHIRE_SIGNER_HTTP_BASE_URL=http://127.0.0.1:17845
 *   armed signer process already running
 *
 * Never retries. On uncertainty: disable signer + mark ledger uncertain.
 */

import { readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { getAddress } from "viem";
import {
  G1_SERVICE_ENDPOINT,
} from "../payment/autonomous/eip3009-demo-session-constants.ts";
import { createSignerHttpClient } from "../payment/autonomous/eip3009-signer-http-client.ts";
import {
  runAutonomousEip3009Hire,
  selectAuthorizedExactOffer,
} from "../payment/autonomous/eip3009-autonomous-hire-runner.ts";
import {
  defaultEip3009RuntimeStateDir,
  runtimeLedgerDir,
} from "../payment/autonomous/eip3009-session-runtime-state.ts";
import { readEip3009SessionProduct } from "../payment/autonomous/eip3009-session-product-store.ts";
import type { PaymentRequiredEnvelope } from "../payment/x402-buyer/types.ts";

function fail(code: number, payload: unknown): never {
  console.error(JSON.stringify(payload));
  process.exit(code);
}

function readTokenFile(path: string): string {
  const st = statSync(path);
  if ((st.mode & 0o077) !== 0) {
    fail(2, { ok: false, reason: "token_file_permissions_too_open" });
  }
  return readFileSync(path, "utf8").trim();
}

async function main(): Promise<void> {
  const live =
    process.env.AGENTHIRE_CONFIRM_LIVE_PAID_X402 === "YES" &&
    process.argv.includes("--live");

  if (live) {
    // Phase 2 gate — Phase 1 must not reach here.
    const tokenFile = process.env.AGENTHIRE_EIP3009_SIGNER_TOKEN_FILE?.trim();
    const baseUrl = process.env.AGENTHIRE_SIGNER_HTTP_BASE_URL?.trim();
    if (!tokenFile || !baseUrl) {
      fail(2, {
        ok: false,
        reason: "live_requires_token_file_and_signer_base_url",
      });
    }
    const product = readEip3009SessionProduct();
    if (product.signerRuntimeStatus !== "armed") {
      fail(2, { ok: false, reason: "product_signer_not_armed" });
    }
    if (!product.sessionAddress || !product.sessionId) {
      fail(2, { ok: false, reason: "product_missing_session" });
    }

    const unpaid = await fetch(G1_SERVICE_ENDPOINT, {
      headers: { accept: "application/json" },
    });
    const envelope = (await unpaid.json()) as PaymentRequiredEnvelope;
    const selected = selectAuthorizedExactOffer(envelope);
    if (!selected.ok) {
      fail(2, { ok: false, reason: selected.reason, matchCount: selected.matchCount });
    }

    const token = readTokenFile(tokenFile);
    const client = createSignerHttpClient({ baseUrl, serviceToken: token });
    const st = await client.status();
    if (!st.enabled || !st.armed) {
      fail(2, { ok: false, reason: "signer_not_enabled" });
    }
    if (getAddress(st.sessionAddress) !== getAddress(product.sessionAddress)) {
      fail(2, { ok: false, reason: "signer_session_mismatch" });
    }

    const stateDir =
      process.env.AGENTHIRE_EIP3009_STATE_DIR?.trim() ||
      defaultEip3009RuntimeStateDir();
    const result = await runAutonomousEip3009Hire({
      mode: "live_paid",
      livePaidConfirm: true,
      sessionId: product.sessionId,
      sessionAddress: product.sessionAddress,
      signer: client.asConstrainedSigner(),
      ledgerDir: runtimeLedgerDir(stateDir),
      envelope,
      sellerUrl: G1_SERVICE_ENDPOINT,
      disableSigner: async (reason) => {
        await client.disable(reason);
      },
    });

    const outDir = "docs/day15/evidence/d153d4dg2b";
    mkdirSync(outDir, { recursive: true });
    writeFileSync(
      join(outDir, "phase2-live-hire-result.json"),
      `${JSON.stringify(result, null, 2)}\n`,
    );
    console.log(
      JSON.stringify({
        ok: result.ok,
        reason: result.reason ?? null,
        ledgerState: result.ledgerState,
        httpStatus: result.httpStatus,
        settlement: result.settlement,
        secrets: "never_printed",
      }),
    );
    process.exit(result.ok ? 0 : 1);
  }

  console.log(
    JSON.stringify({
      ok: true,
      prepared: true,
      livePaid: false,
      note: "Phase 1 — runner prepared. Dry-run covered by vitest. Live requires --live + AGENTHIRE_CONFIRM_LIVE_PAID_X402=YES after PO confirms armed.",
      script: "src/scripts/d153d4dg-run-one-shot-hire.ts",
    }),
  );
}

main().catch((e) =>
  fail(1, { ok: false, reason: e instanceof Error ? e.message : String(e) }),
);
