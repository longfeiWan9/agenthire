#!/usr/bin/env node
/**
 * D15.3-D4D-G1/G2-A — Human-operated session EOA setup helper (hardened).
 *
 * DESIGN RULES:
 * - CSPRNG via viem generatePrivateKey (Node crypto under the hood).
 * - Writes private key ONLY via O_EXCL (wx) to a mode-0600 file OUTSIDE the repo.
 * - Prints ONLY the public address (+ paths) to stdout — never the private key.
 * - No network I/O. No telemetry. Errors never include key material.
 * - Coding agents must NOT run this for a real Gate without separate human auth.
 *
 * Usage (human, isolated host / separate OS user recommended):
 *   AGENTHIRE_CONFIRM_REAL_SESSION_KEYGEN=YES \
 *   AGENTHIRE_SESSION_KEY_DIR="$HOME/Library/Application Support/AgentHire/eip3009-sessions/keys" \
 *     node src/scripts/d153d4dg1-human-session-eoa-setup.mjs
 *
 * Dry / throwaway test (allowed for agents):
 *   AGENTHIRE_SESSION_KEY_DIR=/tmp/agenthire-throwaway-keys \
 *   AGENTHIRE_ALLOW_THROWAWAY_KEYGEN=1 \
 *     node src/scripts/d153d4dg1-human-session-eoa-setup.mjs --throwaway
 */

import {
  mkdirSync,
  chmodSync,
  openSync,
  writeSync,
  fsyncSync,
  closeSync,
  unlinkSync,
  existsSync,
  realpathSync,
  fchmodSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const throwaway = process.argv.includes("--throwaway");
const allowThrowaway = process.env.AGENTHIRE_ALLOW_THROWAWAY_KEYGEN === "1";
const cwd = realpathSync(process.cwd());

function fail(code, payload) {
  console.error(JSON.stringify(payload));
  process.exit(code);
}

function assertOutsideRepo(dir) {
  const abs = resolve(dir);
  const repo = cwd.endsWith(sep) ? cwd : cwd + sep;
  if (abs === cwd || abs.startsWith(repo)) {
    throw new Error(
      "Refusing to write session key under the repository tree. Choose a path outside the repo.",
    );
  }
  const norm = abs.replace(/\\/g, "/");
  if (
    norm.includes("/docs/") ||
    norm.includes("/.git/") ||
    norm.endsWith("/.git")
  ) {
    throw new Error("Refusing docs/ or .git key locations.");
  }
}

function defaultKeyDir() {
  if (process.env.AGENTHIRE_SESSION_KEY_DIR?.trim()) {
    return process.env.AGENTHIRE_SESSION_KEY_DIR.trim();
  }
  return join(
    homedir(),
    "Library",
    "Application Support",
    "AgentHire",
    "eip3009-sessions",
    "keys",
  );
}

/**
 * Exclusive durable write: O_EXCL open → write → fsync → close → chmod 0600.
 * On any failure after open, unlink the partial file (best-effort).
 * Never places temp files under the repo.
 */
function writeKeyExclusive(keyPath, keyMaterial) {
  let fd = null;
  try {
    fd = openSync(keyPath, "wx", 0o600);
    try {
      fchmodSync(fd, 0o600);
    } catch {
      /* best-effort on platforms without fchmod */
    }
    const buf = Buffer.from(`${keyMaterial}\n`, "utf8");
    writeSync(fd, buf, 0, buf.length, 0);
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    chmodSync(keyPath, 0o600);
  } catch (e) {
    if (fd != null) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
    try {
      if (existsSync(keyPath)) unlinkSync(keyPath);
    } catch {
      /* ignore */
    }
    const code = /** @type {NodeJS.ErrnoException} */ (e).code;
    if (code === "EEXIST") {
      fail(4, {
        ok: false,
        error: "key file already exists (O_EXCL refused overwrite)",
        keyPath,
      });
    }
    fail(5, {
      ok: false,
      error: `key_write_failed:${String(/** @type {Error} */ (e).message ?? e)}`,
      keyPath,
    });
  }
}

if (throwaway && !allowThrowaway) {
  fail(2, {
    ok: false,
    error:
      "Throwaway keygen requires AGENTHIRE_ALLOW_THROWAWAY_KEYGEN=1 (tests only).",
  });
}

if (!throwaway && process.env.AGENTHIRE_CONFIRM_REAL_SESSION_KEYGEN !== "YES") {
  fail(3, {
    ok: false,
    error:
      "Real session keygen blocked. Set AGENTHIRE_CONFIRM_REAL_SESSION_KEYGEN=YES only after separate human authorization. For tests use --throwaway with AGENTHIRE_ALLOW_THROWAWAY_KEYGEN=1.",
    didNotGenerateKey: true,
  });
}

let keyDir;
try {
  keyDir = defaultKeyDir();
  assertOutsideRepo(keyDir);
} catch (e) {
  fail(6, {
    ok: false,
    error: String(/** @type {Error} */ (e).message ?? e),
    didNotGenerateKey: true,
  });
}

mkdirSync(keyDir, { recursive: true, mode: 0o700 });
chmodSync(keyDir, 0o700);

// CSPRNG — viem generatePrivateKey uses crypto.getRandomValues.
let privateKey = generatePrivateKey();
let account;
try {
  account = privateKeyToAccount(privateKey);
} catch (e) {
  privateKey = /** @type {any} */ ("0x");
  fail(7, {
    ok: false,
    error: "eoa_derivation_failed",
    didNotGenerateKey: false,
    note: "key material not written; process should exit",
  });
}

const keyPath = join(keyDir, `session-${account.address.toLowerCase()}.key`);
writeKeyExclusive(keyPath, privateKey);
// Drop local reference as much as JS allows (not a security boundary alone).
privateKey = /** @type {any} */ (null);

const out = {
  ok: true,
  throwaway,
  publicAddress: account.address,
  keyPath,
  keyMode: "0600",
  keyDirMode: "0700",
  writeMethod: "O_EXCL+fsync",
  note: "Private key written to keyPath only. It is NOT printed here. Record publicAddress in AgentHire session product; never commit keyPath. chmod 0600 does NOT protect against other processes as the same OS user.",
  nextSteps: [
    "Export publicAddress into session product record (address only)",
    "Prefer separate OS user / terminal outside Cursor for key + signer process",
    "Configure AGENTHIRE_EIP3009_STATE_DIR to app-support path",
    "Arm isolated signer process with service token + key file injection",
    "Acquire exclusive signer-instance.lock",
    "After Gate: disable signer, shred key file, sweep residual USDC",
  ],
};

console.log(JSON.stringify(out, null, 2));
