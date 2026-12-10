#!/usr/bin/env node
/**
 * D15.3-D4D-G1 — Human-operated session EOA setup helper.
 *
 * DESIGN RULES:
 * - Writes the private key ONLY to a mode-0600 file OUTSIDE the repo.
 * - Prints ONLY the public address (+ paths) to stdout.
 * - Never prints, logs, or returns the private key.
 * - Coding agents must NOT run this for a real Gate without separate human auth.
 *
 * Usage (human, isolated host):
 *   AGENTHIRE_SESSION_KEY_DIR="$HOME/Library/Application Support/AgentHire/eip3009-sessions/keys" \
 *     node src/scripts/d153d4dg1-human-session-eoa-setup.mjs
 *
 * Dry / throwaway test (allowed for agents):
 *   AGENTHIRE_SESSION_KEY_DIR=/tmp/agenthire-throwaway-keys \
 *   AGENTHIRE_ALLOW_THROWAWAY_KEYGEN=1 \
 *     node src/scripts/d153d4dg1-human-session-eoa-setup.mjs --throwaway
 */

import { mkdirSync, writeFileSync, chmodSync, existsSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const throwaway = process.argv.includes("--throwaway");
const allowThrowaway = process.env.AGENTHIRE_ALLOW_THROWAWAY_KEYGEN === "1";
const cwd = realpathSync(process.cwd());

function assertOutsideRepo(dir) {
  const abs = resolve(dir);
  const repo = cwd.endsWith(sep) ? cwd : cwd + sep;
  if (abs === cwd || abs.startsWith(repo)) {
    throw new Error(
      "Refusing to write session key under the repository tree. Choose a path outside the repo.",
    );
  }
  if (abs.includes(`${sep}docs${sep}`) || abs.includes(`${sep}.git${sep}`)) {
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

if (throwaway && !allowThrowaway) {
  console.error(
    JSON.stringify({
      ok: false,
      error:
        "Throwaway keygen requires AGENTHIRE_ALLOW_THROWAWAY_KEYGEN=1 (tests only).",
    }),
  );
  process.exit(2);
}

if (!throwaway && process.env.AGENTHIRE_CONFIRM_REAL_SESSION_KEYGEN !== "YES") {
  console.error(
    JSON.stringify({
      ok: false,
      error:
        "Real session keygen blocked. Set AGENTHIRE_CONFIRM_REAL_SESSION_KEYGEN=YES only after separate human authorization. For tests use --throwaway with AGENTHIRE_ALLOW_THROWAWAY_KEYGEN=1.",
      didNotGenerateKey: true,
    }),
  );
  process.exit(3);
}

const keyDir = defaultKeyDir();
assertOutsideRepo(keyDir);
mkdirSync(keyDir, { recursive: true, mode: 0o700 });
chmodSync(keyDir, 0o700);

const privateKey = generatePrivateKey();
const account = privateKeyToAccount(privateKey);
const keyPath = join(keyDir, `session-${account.address.toLowerCase()}.key`);
if (existsSync(keyPath)) {
  console.error(
    JSON.stringify({ ok: false, error: "key file already exists", keyPath }),
  );
  process.exit(4);
}

// Write key then immediately drop the in-memory value from further output paths.
writeFileSync(keyPath, `${privateKey}\n`, { mode: 0o600, flag: "wx" });
chmodSync(keyPath, 0o600);

const out = {
  ok: true,
  throwaway,
  publicAddress: account.address,
  keyPath,
  keyMode: "0600",
  keyDirMode: "0700",
  note: "Private key written to keyPath only. It is NOT printed here. Record publicAddress in AgentHire session product; never commit keyPath.",
  nextSteps: [
    "Export publicAddress into session product record (address only)",
    "Configure AGENTHIRE_EIP3009_STATE_DIR to app-support path",
    "Arm isolated signer process with service token + key file injection",
    "Acquire exclusive signer-instance.lock",
    "After Gate: disable signer, shred key file, sweep residual USDC",
  ],
};

console.log(JSON.stringify(out, null, 2));
