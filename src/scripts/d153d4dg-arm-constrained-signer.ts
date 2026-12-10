#!/usr/bin/env node
/**
 * D15.3-D4D-G Phase 1 — Human-operated constrained signer arming.
 *
 * Run in YOUR OWN terminal outside Cursor. Never paste the private key or
 * service token into chat. Coding agents must not run this against a real key.
 *
 * Required env:
 *   AGENTHIRE_CONFIRM_ARM_SIGNER=YES
 *   AGENTHIRE_EIP3009_STATE_DIR=.../AgentHire/eip3009-sessions
 *   AGENTHIRE_SESSION_KEY_FILE=.../keys/session-0x....key
 *   AGENTHIRE_EIP3009_SIGNER_TOKEN_FILE=.../service-token   (0600; PO-created)
 *   AGENTHIRE_EXPECT_SESSION_ADDRESS=0x455534...
 *
 * Optional:
 *   AGENTHIRE_SIGNER_HTTP_PORT=17845
 *   AGENTHIRE_SESSION_ID=demo_6b1a122d
 */

import { readFileSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { join, resolve } from "node:path";
import { getAddress, isAddress, isHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  G1_APPROVED_RECIPIENT,
  G1_BASE_SEPOLIA_USDC,
  G1_MAX_AMOUNT_ATOMIC,
  G1_SERVICE_ENDPOINT,
} from "../payment/autonomous/eip3009-demo-session-constants.ts";
import { startSignerHttpService } from "../payment/autonomous/eip3009-signer-http-service.ts";
import {
  acquireExclusiveSignerInstanceLock,
  assertRuntimeStateDirAllowed,
  defaultEip3009RuntimeStateDir,
  ensureRuntimeStateScaffold,
  runtimeLedgerDir,
} from "../payment/autonomous/eip3009-session-runtime-state.ts";
import {
  createDurableLedger,
  readDurableLedger,
} from "../payment/autonomous/eip3009-session-durable-ledger.ts";
import { activateDemoSessionArming } from "../payment/autonomous/eip3009-demo-session-lifecycle.ts";
import { DEMO_SESSION_ACTIVATION_TTL_SEC } from "../payment/autonomous/eip3009-demo-session-lifecycle-core.ts";
import { readEip3009SessionProduct } from "../payment/autonomous/eip3009-session-product-store.ts";

function fail(code: number, payload: unknown): never {
  console.error(JSON.stringify(payload));
  process.exit(code);
}

function readTokenFile(path: string): string {
  const st = statSync(path);
  if ((st.mode & 0o077) !== 0) {
    fail(2, {
      ok: false,
      reason: "token_file_permissions_too_open",
      mode: (st.mode & 0o777).toString(8),
      hint: "chmod 600 the token file",
    });
  }
  const token = readFileSync(path, "utf8").trim();
  if (token.length < 16) {
    fail(2, { ok: false, reason: "token_too_short_min_16" });
  }
  return token;
}

function readKeyFile(path: string): Hex {
  const st = statSync(path);
  if ((st.mode & 0o077) !== 0) {
    fail(2, {
      ok: false,
      reason: "key_file_permissions_too_open",
      mode: (st.mode & 0o777).toString(8),
      hint: "chmod 600 the key file",
    });
  }
  const raw = readFileSync(path, "utf8").trim();
  const key = (raw.startsWith("0x") ? raw : `0x${raw}`) as Hex;
  if (!isHex(key) || key.length !== 66) {
    fail(2, { ok: false, reason: "invalid_key_format" });
  }
  return key;
}

async function main(): Promise<void> {
  if (process.env.AGENTHIRE_CONFIRM_ARM_SIGNER !== "YES") {
    fail(2, {
      ok: false,
      reason: "set_AGENTHIRE_CONFIRM_ARM_SIGNER=YES",
    });
  }

  const stateDir =
    process.env.AGENTHIRE_EIP3009_STATE_DIR?.trim() ||
    defaultEip3009RuntimeStateDir();
  const allow = assertRuntimeStateDirAllowed(stateDir);
  if (!allow.ok) fail(2, allow);

  const keyFile = process.env.AGENTHIRE_SESSION_KEY_FILE?.trim();
  const tokenFile = process.env.AGENTHIRE_EIP3009_SIGNER_TOKEN_FILE?.trim();
  const expectAddr = process.env.AGENTHIRE_EXPECT_SESSION_ADDRESS?.trim();
  if (!keyFile || !tokenFile || !expectAddr) {
    fail(2, {
      ok: false,
      reason:
        "require_AGENTHIRE_SESSION_KEY_FILE_and_TOKEN_FILE_and_EXPECT_SESSION_ADDRESS",
    });
  }
  if (!isAddress(expectAddr)) {
    fail(2, { ok: false, reason: "invalid_expect_address" });
  }

  const product = readEip3009SessionProduct();
  if (product.fundingStatus !== "funded_confirmed") {
    fail(2, {
      ok: false,
      reason: "product_not_funded_confirmed",
      fundingStatus: product.fundingStatus,
    });
  }
  if (product.signerRuntimeStatus === "armed") {
    fail(2, { ok: false, reason: "already_armed_in_product" });
  }
  if (
    !product.sessionAddress ||
    getAddress(product.sessionAddress) !== getAddress(expectAddr)
  ) {
    fail(2, {
      ok: false,
      reason: "product_session_address_mismatch",
      productSession: product.sessionAddress,
      expect: expectAddr,
    });
  }

  const sessionId =
    process.env.AGENTHIRE_SESSION_ID?.trim() ||
    product.sessionId ||
    "demo_session";

  ensureRuntimeStateScaffold(stateDir);
  const lock = acquireExclusiveSignerInstanceLock(stateDir);
  if (!lock.ok) fail(2, lock);

  const privateKey = readKeyFile(resolve(keyFile));
  const account = privateKeyToAccount(privateKey);
  if (getAddress(account.address) !== getAddress(expectAddr)) {
    fail(2, {
      ok: false,
      reason: "keyfile_address_mismatch_expect",
      derived: account.address,
      expect: expectAddr,
    });
  }

  const serviceToken = readTokenFile(resolve(tokenFile));
  const activatedAtUnix = Math.floor(Date.now() / 1000);
  const expiresAtUnix = activatedAtUnix + DEMO_SESSION_ACTIVATION_TTL_SEC;
  const policy = {
    chainId: 84532,
    token: G1_BASE_SEPOLIA_USDC,
    recipient: G1_APPROVED_RECIPIENT,
    maxAmount: G1_MAX_AMOUNT_ATOMIC,
    expiresAtUnix,
    oneShot: true as const,
  };

  const ledgerDir = runtimeLedgerDir(stateDir);
  const existing = readDurableLedger(sessionId, ledgerDir);
  if (existing && existing.state !== "active" && existing.state !== "expired") {
    fail(2, {
      ok: false,
      reason: `ledger_not_reusable:${existing.state}`,
    });
  }
  createDurableLedger({
    sessionId,
    policy,
    sessionAddress: account.address,
    dir: ledgerDir,
    note: `Armed for ${G1_SERVICE_ENDPOINT} — 30m TTL from arming; one-shot`,
    initializeRuntime: false,
  });

  const port = process.env.AGENTHIRE_SIGNER_HTTP_PORT
    ? Number(process.env.AGENTHIRE_SIGNER_HTTP_PORT)
    : 17845;

  const handle = await startSignerHttpService({
    privateKey,
    serviceToken,
    policy,
    sessionId,
    ledgerDir,
    host: "127.0.0.1",
    port,
    activatedAtUnix,
  });

  // Drop local key reference (service retains in closure until process exit).
  // Product mark armed — TTL clock starts now.
  activateDemoSessionArming();

  const statusPath = join(stateDir, "armed-status.json");
  const publicStatus = handle.status();
  writeFileSync(
    statusPath,
    `${JSON.stringify(
      {
        ...publicStatus,
        maxAmount: publicStatus.policy.maxAmount.toString(),
        policy: {
          ...publicStatus.policy,
          maxAmount: publicStatus.policy.maxAmount.toString(),
        },
        endpointHint: G1_SERVICE_ENDPOINT,
        howToConfirm: `curl -s http://127.0.0.1:${handle.port}/status`,
        howToDisable: `curl -s -X POST http://127.0.0.1:${handle.port}/disable -H "Authorization: Bearer $(cat TOKEN_FILE)" -H 'content-type: application/json' -d '{"reason":"emergency"}'`,
        coordinatorTokenHandoff:
          "Export AGENTHIRE_EIP3009_SIGNER_TOKEN_FILE to the same 0600 file for the Phase-2 runner process only. Same-OS-user processes (including Cursor) can still read that file.",
      },
      null,
      2,
    )}\n`,
  );
  try {
    chmodSync(statusPath, 0o644);
  } catch {
    /* ignore */
  }

  // State-only stdout — never token/key.
  console.log(
    JSON.stringify({
      ok: true,
      armed: true,
      sessionAddress: account.address,
      sessionId,
      listen: `http://127.0.0.1:${handle.port}`,
      statusUrl: `http://127.0.0.1:${handle.port}/status`,
      activatedAtUnix,
      expiresAtUnix,
      ttlSeconds: DEMO_SESSION_ACTIVATION_TTL_SEC,
      ledgerState: "active",
      statusFile: statusPath,
      secrets: "never_printed",
      tellCoordinator: "armed",
    }),
  );

  const shutdown = async (reason: string) => {
    try {
      handle.isolated.disable(reason, { serviceToken });
    } catch {
      /* ignore */
    }
    lock.handle.release();
    await handle.close().catch(() => undefined);
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown("sigint");
  });
  process.on("SIGTERM", () => {
    void shutdown("sigterm");
  });

  // Keep process alive until disable/signal.
  await new Promise(() => {
    /* park */
  });
}

main().catch((e) => {
  fail(1, {
    ok: false,
    reason: e instanceof Error ? e.message : String(e),
  });
});
