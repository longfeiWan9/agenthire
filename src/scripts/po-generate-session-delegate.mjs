#!/usr/bin/env node
/**
 * D15.3-D4D-B — PO-operated session-delegate key generation.
 *
 * HUMAN-OPERATED ONLY. Do not run from Cursor against real custody.
 * Writes private key ONLY to an outside-repo env file (mode 0600).
 * Prints ONLY the public address. Never logs the private key.
 */

import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { mkdirSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const FORCE = process.argv.includes("--force");
const dir = process.env.AGHIRE_SESSION_DELEGATE_DIR ?? join(homedir(), ".agenthire");
const secretPath =
  process.env.AGHIRE_SESSION_DELEGATE_SECRET_PATH ??
  join(dir, "base-sepolia-session-delegate.env");
const attestationPath =
  process.env.AGHIRE_SESSION_DELEGATE_ATTESTATION_PATH ??
  join(dir, "base-sepolia-session-delegate.attestation.json");

if (existsSync(secretPath) && !FORCE) {
  console.error(
    `Refusing to overwrite existing secret at ${secretPath}. Pass --force only if intentional.`,
  );
  process.exit(2);
}

mkdirSync(dir, { recursive: true, mode: 0o700 });

const privateKey = generatePrivateKey();
const account = privateKeyToAccount(privateKey);
const address = account.address;

const envBody = [
  "# AgentHire Base Sepolia session delegate — SECRET — never commit",
  `# createdAt=${new Date().toISOString()}`,
  `AGHIRE_SESSION_DELEGATE_ADDRESS=${address}`,
  `AGHIRE_SESSION_DELEGATE_PRIVATE_KEY=${privateKey}`,
  "",
].join("\n");

writeFileSync(secretPath, envBody, { mode: 0o600, flag: "w" });
chmodSync(secretPath, 0o600);

const attestation = {
  kind: "session-delegate",
  address,
  createdAtIso: new Date().toISOString(),
  note: "Public attestation only. Private key lives in sibling .env outside the repo.",
  chainId: 84532,
  role: "constrained-session-delegate",
};

writeFileSync(attestationPath, `${JSON.stringify(attestation, null, 2)}\n`, {
  mode: 0o600,
  flag: "w",
});
chmodSync(attestationPath, 0o600);

// CRITICAL: print public address only — never private key / never secret path contents.
console.log(address);
console.error(`Wrote secret (0600) outside repo. Attestation: ${attestationPath}`);
console.error("Public address printed above. Private key was NOT printed.");
