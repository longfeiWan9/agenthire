#!/usr/bin/env node
/**
 * D15.3-D4D-B — PO records a confirmed AgentHire-controlled lab seller payTo.
 * Public address only. Outside-repo attestation. No private keys.
 */

import { mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getAddress, isAddress } from "viem";

const FORBIDDEN = new Set(
  [
    "0xaBF4FAbd7c416fB67202E5f9002389Fc75e2a9D0", // Mainnet Agent402
    "0x00000000000000000000000000000000000000A4", // local Anvil fixture
  ].map((a) => a.toLowerCase()),
);

const args = process.argv.slice(2);
const idx = args.indexOf("--address");
const raw = idx >= 0 ? args[idx + 1] : null;
if (!raw || !isAddress(raw)) {
  console.error("Usage: node src/scripts/po-record-lab-seller-payto.mjs --address 0x…");
  process.exit(1);
}

const address = getAddress(raw);
if (FORBIDDEN.has(address.toLowerCase())) {
  console.error(
    "Refusing forbidden payTo (Mainnet Agent402 or local Anvil fixture). Use a dedicated Base Sepolia AgentHire-controlled address.",
  );
  process.exit(2);
}

const dir = process.env.AGHIRE_LAB_SELLER_DIR ?? join(homedir(), ".agenthire");
const attestationPath =
  process.env.AGHIRE_LAB_SELLER_PAYTO_ATTESTATION_PATH ??
  join(dir, "base-sepolia-lab-seller-payto.attestation.json");

mkdirSync(dir, { recursive: true, mode: 0o700 });

const attestation = {
  kind: "lab-seller-payto",
  address,
  createdAtIso: new Date().toISOString(),
  note: "AgentHire-controlled Base Sepolia lab seller recipient. Public only.",
  chainId: 84532,
  label: "AgentHire-controlled Base Sepolia ERC-7710 lab seller",
};

writeFileSync(attestationPath, `${JSON.stringify(attestation, null, 2)}\n`, {
  mode: 0o600,
  flag: "w",
});
chmodSync(attestationPath, 0o600);

console.log(address);
console.error(`Wrote public attestation: ${attestationPath}`);
