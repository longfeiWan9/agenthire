/**
 * Deterministic EVM address validation (adapter / application boundary).
 *
 * Rules:
 * - Exact 20-byte hex (`0x` + 40 hex chars)
 * - All-lowercase or all-uppercase hex body → accepted (not checksummed)
 * - Mixed-case → must match EIP-55 checksum
 * - Syntactic validity ≠ active wallet / funded account
 * - No ENS / name resolution is invented here
 *
 * OFFLINE / NO_NETWORK
 */

import { getAddress, isAddress } from "viem";
import { err, ok } from "./validation.ts";
import type { ValidationResult } from "./types.ts";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
/** Near-miss shapes we refuse without inventing ENS resolution. */
const ENS_LIKE_RE = /\.(eth|crypto|xyz|luxe|kred|nft|dao|blockchain)$/i;

function isAllLowerHex(body: string): boolean {
  return body === body.toLowerCase();
}

function isAllUpperHex(body: string): boolean {
  return body === body.toUpperCase();
}

/**
 * Validate an EVM address candidate. Never resolves ENS.
 * On success returns the checksummed `0x…` form (lower/upper inputs are
 * normalized to EIP-55; already-correct mixed case is preserved via getAddress).
 */
export function validateEvmAddress(
  raw: unknown,
): ValidationResult<`0x${string}`> {
  if (typeof raw !== "string") {
    return err("invalidType", "address must be a string");
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return err(
      "invalidAddress",
      "address must be a non-empty 0x-prefixed hex string",
    );
  }
  if (
    ENS_LIKE_RE.test(trimmed) ||
    (!trimmed.startsWith("0x") && trimmed.includes("."))
  ) {
    return err(
      "ensNotSupported",
      "ENS / name addresses are not resolved here — paste a 0x EVM address (20 bytes). A valid address format does not mean the wallet is active.",
    );
  }
  if (!ADDRESS_RE.test(trimmed)) {
    return err(
      "invalidAddress",
      "address must be exactly 0x followed by 40 hexadecimal characters (20 bytes). A valid format does not mean the wallet is active or funded.",
    );
  }

  const body = trimmed.slice(2);

  if (isAllLowerHex(body) || isAllUpperHex(body)) {
    // Not checksummed — accept and return canonical EIP-55 form.
    return ok(getAddress(`0x${body.toLowerCase()}`));
  }

  // Mixed-case must match EIP-55.
  if (!isAddress(trimmed, { strict: true })) {
    return err(
      "invalidChecksum",
      "mixed-case address failed EIP-55 checksum verification. Paste a correct checksum, or use all-lowercase / all-uppercase hex. Format validity is not proof the wallet is active.",
    );
  }

  return ok(getAddress(trimmed));
}

/** True when the string looks address-shaped enough to attempt validation. */
export function looksLikeEvmAddressCandidate(raw: string): boolean {
  const t = raw.trim();
  if (ADDRESS_RE.test(t)) return true;
  if (/^0x[0-9a-fA-F]{1,39}$/.test(t)) return true;
  if (/^0x[0-9a-fA-F]{41,}$/.test(t)) return true;
  if (ENS_LIKE_RE.test(t)) return true;
  return false;
}

/** Extract the first 0x + 40 hex candidate from free text (format only). */
export function extractEvmAddressCandidate(text: string): string | null {
  const match = text.match(/0x[0-9a-fA-F]{40}/);
  return match?.[0] ?? null;
}

export function describeEvmAddressError(code: string, message: string): string {
  switch (code) {
    case "invalidChecksum":
    case "ensNotSupported":
      return message;
    case "invalidType":
      return "That wallet address must be text — paste a 0x EVM address.";
    default:
      return message;
  }
}
