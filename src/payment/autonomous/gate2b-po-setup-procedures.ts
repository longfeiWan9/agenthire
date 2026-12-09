/**
 * D15.3-D4D-B — Human-operated setup procedures for unresolved Gate 2B fields.
 * Cursor never generates real custody keys or invents payTo addresses.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Address, getAddress, isAddress } from "viem";

export const GATE2B_PO_SETUP_VERSION = "d153d4d-b-po-setup@1" as const;

/** Default outside-repo path for session-delegate public attestation (env may override). */
export function defaultSessionDelegateAttestationPath(): string {
  return (
    process.env.AGHIRE_SESSION_DELEGATE_ATTESTATION_PATH ??
    join(homedir(), ".agenthire", "base-sepolia-session-delegate.attestation.json")
  );
}

/** Default outside-repo path for lab seller payTo attestation. */
export function defaultLabSellerPayToAttestationPath(): string {
  return (
    process.env.AGHIRE_LAB_SELLER_PAYTO_ATTESTATION_PATH ??
    join(homedir(), ".agenthire", "base-sepolia-lab-seller-payto.attestation.json")
  );
}

export type PublicAddressAttestation = {
  readonly kind: "session-delegate" | "lab-seller-payto";
  readonly address: Address;
  readonly createdAtIso: string;
  readonly note: string;
};

function tryReadAttestation(
  path: string,
  expectedKind: PublicAddressAttestation["kind"],
): PublicAddressAttestation | null {
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<
      PublicAddressAttestation
    >;
    if (raw.kind !== expectedKind) return null;
    if (typeof raw.address !== "string" || !isAddress(raw.address)) return null;
    // Never accept files that look like they contain private key material.
    const asText = JSON.stringify(raw).toLowerCase();
    if (
      asText.includes("privatekey") ||
      asText.includes("private_key") ||
      asText.includes("mnemonic") ||
      asText.includes("secret")
    ) {
      throw new Error(
        `Refusing attestation at ${path}: looks like it may contain secret material`,
      );
    }
    return {
      kind: expectedKind,
      address: getAddress(raw.address),
      createdAtIso:
        typeof raw.createdAtIso === "string"
          ? raw.createdAtIso
          : new Date().toISOString(),
      note: typeof raw.note === "string" ? raw.note : "",
    };
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Refusing")) throw err;
    return null;
  }
}

export function readPinnedSessionDelegateAddress(): Address | null {
  const att = tryReadAttestation(
    defaultSessionDelegateAttestationPath(),
    "session-delegate",
  );
  return att?.address ?? null;
}

export function readPinnedLabSellerPayTo(): Address | null {
  const att = tryReadAttestation(
    defaultLabSellerPayToAttestationPath(),
    "lab-seller-payto",
  );
  return att?.address ?? null;
}

export function describeSessionDelegateSetupProcedure(): {
  readonly status: "REQUIRES_PO";
  readonly addressStatus: "UNRESOLVED";
  readonly script: string;
  readonly steps: readonly string[];
  readonly forbidden: readonly string[];
} {
  return {
    status: "REQUIRES_PO",
    addressStatus: "UNRESOLVED",
    script: "src/scripts/po-generate-session-delegate.mjs",
    steps: [
      "1. On the PO machine (not Cursor), run: node src/scripts/po-generate-session-delegate.mjs",
      "2. Script generates a fresh secp256k1 key, writes SECRET to ~/.agenthire/base-sepolia-session-delegate.env (mode 0600) OUTSIDE the repo",
      "3. Script writes PUBLIC attestation JSON (address only) beside it",
      "4. Script prints ONLY the public address to stdout — never the private key",
      "5. PO confirms the printed address matches the attestation file",
      "6. Runtime later loads the env file through a controlled signer boundary (Gate 4) — never commit the env file",
      "7. Compromised delegate remains bounded by on-chain caveats; no auto-retries; revoke via Hybrid disableDelegation",
    ],
    forbidden: [
      "Do not use Foundry/Anvil default keys",
      "Do not reuse historical lab test keys",
      "Do not hardcode private keys in source/tests/evidence",
      "Do not paste private keys or recovery phrases into Cursor",
      "Do not let Cursor run this script for real custody",
      "Do not treat a placeholder address as ready",
    ],
  };
}

export function describeLabSellerPayToSetupProcedure(): {
  readonly status: "REQUIRES_PO";
  readonly addressStatus: "UNRESOLVED";
  readonly script: string;
  readonly steps: readonly string[];
  readonly forbidden: readonly string[];
} {
  return {
    status: "REQUIRES_PO",
    addressStatus: "UNRESOLVED",
    script: "src/scripts/po-record-lab-seller-payto.mjs",
    steps: [
      "1. PO creates or nominates a dedicated Base Sepolia recipient EOA under AgentHire control (fresh dedicated EOA preferred)",
      "2. Confirm the address on a Base Sepolia explorer (read-only)",
      "3. Run: node src/scripts/po-record-lab-seller-payto.mjs --address 0x…",
      "4. Script writes PUBLIC attestation only under ~/.agenthire/ (outside repo); prints the checksummed address",
      "5. Lab seller HTTP host (separate deploy approval) must use that exact payTo in 402 accepts",
      "6. Until attestation exists, Gate 2B remains NON-SIGNABLE",
    ],
    forbidden: [
      "Do not invent a seller recipient",
      "Do not reuse Mainnet Agent402 payTo 0xaBF4…a9D0",
      "Do not reuse local Anvil fixture payTo 0x…00A4",
      "Do not claim a public seller is live from this attestation alone",
    ],
  };
}
