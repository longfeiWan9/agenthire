#!/usr/bin/env node
/**
 * D15.3-D4D-G1/G2-A/G2-B — Human-operated session EOA setup helper (hardened).
 *
 * DESIGN RULES:
 * - CSPRNG via viem generatePrivateKey (Node crypto under the hood).
 * - Writes private key ONLY via O_EXCL (wx) to a mode-0600 file OUTSIDE the repo.
 * - Prints ONLY the public address (+ paths) to stdout — never the private key.
 * - No network I/O. No telemetry. Errors never include key material.
 * - Coding agents must NOT run this for a real Gate without separate human auth.
 *
 * Usage (human, isolated host):
 *   AGENTHIRE_CONFIRM_REAL_SESSION_KEYGEN=YES \
 *   AGENTHIRE_SESSION_KEY_DIR="$HOME/Library/Application Support/AgentHire/eip3009-sessions/keys" \
 *     node src/scripts/d153d4dg1-human-session-eoa-setup.mjs
 *
 * Confirm keyfile → address only (PO terminal; never prints the key):
 *   node src/scripts/d153d4dg1-human-session-eoa-setup.mjs \
 *     --print-address-from-keyfile "$HOME/Library/Application Support/AgentHire/eip3009-sessions/keys/session-0x....key" \
 *     --expect-address 0xYourPublicAddress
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
  readFileSync,
  statSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { getAddress, isAddress } from "viem";

const throwaway = process.argv.includes("--throwaway");
const allowThrowaway = process.env.AGENTHIRE_ALLOW_THROWAWAY_KEYGEN === "1";
const printFromKeyfileIdx = process.argv.indexOf("--print-address-from-keyfile");
const expectAddressIdx = process.argv.indexOf("--expect-address");
const cwd = realpathSync(process.cwd());

function fail(code, payload) {
  console.error(JSON.stringify(payload));
  process.exit(code);
}

function assertOutsideRepo(dirOrFile) {
  const abs = resolve(dirOrFile);
  const repo = cwd.endsWith(sep) ? cwd : cwd + sep;
  if (abs === cwd || abs.startsWith(repo)) {
    throw new Error(
      "Refusing repo-tree key paths. Choose a path outside the repo.",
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
 */
function writeKeyExclusive(keyPath, keyMaterial) {
  let fd = null;
  try {
    fd = openSync(keyPath, "wx", 0o600);
    try {
      fchmodSync(fd, 0o600);
    } catch {
      /* best-effort */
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

/**
 * PO helper: derive public address from a key file; never print the key.
 * Optional --expect-address compares checksummed addresses.
 */
function printAddressFromKeyfile() {
  const keyPath = process.argv[printFromKeyfileIdx + 1];
  if (!keyPath || keyPath.startsWith("--")) {
    fail(8, {
      ok: false,
      error: "missing_keyfile_path_after_--print-address-from-keyfile",
    });
  }
  try {
    assertOutsideRepo(keyPath);
  } catch (e) {
    fail(6, {
      ok: false,
      error: String(/** @type {Error} */ (e).message ?? e),
    });
  }
  if (!existsSync(keyPath)) {
    fail(9, { ok: false, error: "keyfile_not_found", keyPath });
  }
  const st = statSync(keyPath);
  const mode = st.mode & 0o777;
  let raw;
  try {
    raw = readFileSync(keyPath, "utf8").trim();
  } catch (e) {
    fail(10, {
      ok: false,
      error: `keyfile_read_failed:${String(/** @type {Error} */ (e).message ?? e)}`,
      keyPath,
    });
  }
  // Accept only a single hex private key line; never echo it.
  if (!/^0x[a-fA-F0-9]{64}$/.test(raw)) {
    raw = null;
    fail(11, {
      ok: false,
      error: "keyfile_format_invalid_expected_0x_plus_64_hex",
      keyPath,
    });
  }
  let publicAddress;
  try {
    publicAddress = privateKeyToAccount(/** @type {`0x${string}`} */ (raw))
      .address;
  } catch {
    raw = null;
    fail(12, { ok: false, error: "eoa_derivation_failed", keyPath });
  }
  raw = null;

  let matchesExpect = null;
  let expectAddress = null;
  if (expectAddressIdx >= 0) {
    const exp = process.argv[expectAddressIdx + 1];
    if (!exp || !isAddress(exp)) {
      fail(13, { ok: false, error: "invalid_--expect-address" });
    }
    expectAddress = getAddress(exp);
    matchesExpect = getAddress(publicAddress) === expectAddress;
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        mode: "print-address-from-keyfile",
        keyPath,
        keyModeOctal: mode.toString(8).padStart(3, "0"),
        keyModeIs0600: mode === 0o600,
        publicAddress,
        expectAddress,
        matchesExpect,
        note: "Private key was read only to derive publicAddress and is NOT printed.",
      },
      null,
      2,
    ),
  );
  process.exit(matchesExpect === false ? 14 : 0);
}

if (printFromKeyfileIdx >= 0) {
  printAddressFromKeyfile();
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

let privateKey = generatePrivateKey();
let account;
try {
  account = privateKeyToAccount(privateKey);
} catch {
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
privateKey = /** @type {any} */ (null);

console.log(
  JSON.stringify(
    {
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
        "Confirm with --print-address-from-keyfile (address only)",
        "Configure AGENTHIRE_EIP3009_STATE_DIR to app-support path",
        "Arm isolated signer process with service token + key file injection",
        "Acquire exclusive signer-instance.lock",
        "After Gate: disable signer, shred key file, sweep residual USDC",
      ],
    },
    null,
    2,
  ),
);
