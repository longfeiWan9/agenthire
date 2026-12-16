/**
 * D15.3-D4D-G2-A — Isolated constrained EIP-3009 signer service (hardened).
 *
 * NO real key generation in product paths. Throwaway keys only via explicit
 * test factory. Never exposes generic signMessage / arbitrary typed-data /
 * arbitrary transactions. Disable is explicit and permanent for the instance.
 *
 * G2-A: require service-token auth before every sign; drop privateKey from
 * retained closure state; refuse malformed quotes; never serialize secrets.
 */

import { getAddress, type Hex, isAddress, isHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  EIP3009_SESSION_SIGNER_VERSION,
  usdcEip712DomainName,
  validateQuoteAgainstPolicy,
  type ConstrainedEip3009Signer,
  type PaymentQuote,
  type SessionPolicy,
  type SignAuthorizationInput,
} from "./eip3009-session-signer.ts";

export const EIP3009_ISOLATED_SIGNER_VERSION =
  "d153d4d-g2a-isolated-signer-service@2" as const;

export type SignerServiceAuth = {
  /** Opaque service token — never a private key. Compared in constant-time-ish. */
  readonly serviceToken: string;
};

export type IsolatedSignerStatus = {
  readonly version: typeof EIP3009_ISOLATED_SIGNER_VERSION;
  readonly enabled: boolean;
  readonly disabledReason: string | null;
  readonly sessionAddress: `0x${string}` | null;
  readonly policy: SessionPolicy | null;
  readonly exposedMethods: readonly ["signTransferWithAuthorization"];
  readonly forbids: readonly [
    "signMessage",
    "signTypedDataArbitrary",
    "sendTransaction",
    "exportPrivateKey",
    "genericRecovery",
    "automaticFallback",
    "switchWallet",
  ];
};

export type IsolatedSignerService = {
  readonly status: () => IsolatedSignerStatus;
  readonly authenticate: (auth: SignerServiceAuth) => boolean;
  readonly disable: (reason: string, auth: SignerServiceAuth) => boolean;
  readonly asConstrainedSigner: (
    auth: SignerServiceAuth,
  ) => ConstrainedEip3009Signer | { readonly ok: false; readonly reason: string };
};

function tokensEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

function normalizeAmount(value: unknown): bigint | null {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isFinite(value) && Number.isInteger(value)) {
    return BigInt(value);
  }
  if (typeof value === "string" && /^-?\d+$/.test(value)) {
    try {
      return BigInt(value);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Strict request sanitizer — rejects prototype pollution / extra-type coercion.
 */
export function sanitizeSignAuthorizationInput(
  raw: unknown,
):
  | { readonly ok: true; readonly value: SignAuthorizationInput }
  | { readonly ok: false; readonly reason: string } {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "malformed_request" };
  }
  // Reject prototype pollution vectors on the request object.
  if (Object.getPrototypeOf(raw) !== Object.prototype) {
    return { ok: false, reason: "prototype_pollution_rejected" };
  }
  const req = raw as Record<string, unknown>;
  if (
    Object.prototype.hasOwnProperty.call(req, "__proto__") ||
    Object.prototype.hasOwnProperty.call(req, "constructor") ||
    Object.prototype.hasOwnProperty.call(req, "prototype")
  ) {
    return { ok: false, reason: "forbidden_keys" };
  }
  if (typeof req.attemptId !== "string" || req.attemptId.length < 8) {
    return { ok: false, reason: "invalid_attemptId" };
  }
  if (typeof req.from !== "string" || !isAddress(req.from)) {
    return { ok: false, reason: "invalid_from" };
  }
  if (req.validAfterUnix != null && typeof req.validAfterUnix !== "number") {
    return { ok: false, reason: "invalid_validAfterUnix" };
  }
  if (req.validAfterUnix != null && req.validAfterUnix < 0) {
    return { ok: false, reason: "negative_validAfterUnix" };
  }
  const quoteRaw = req.quote;
  if (quoteRaw == null || typeof quoteRaw !== "object" || Array.isArray(quoteRaw)) {
    return { ok: false, reason: "malformed_quote" };
  }
  if (Object.getPrototypeOf(quoteRaw) !== Object.prototype) {
    return { ok: false, reason: "quote_prototype_pollution_rejected" };
  }
  const q = quoteRaw as Record<string, unknown>;
  if (
    Object.prototype.hasOwnProperty.call(q, "__proto__") ||
    Object.prototype.hasOwnProperty.call(q, "constructor") ||
    Object.prototype.hasOwnProperty.call(q, "prototype")
  ) {
    return { ok: false, reason: "quote_forbidden_keys" };
  }
  if (typeof q.chainId !== "number" || !Number.isInteger(q.chainId) || q.chainId <= 0) {
    return { ok: false, reason: "invalid_chainId" };
  }
  if (typeof q.token !== "string" || !isAddress(q.token)) {
    return { ok: false, reason: "invalid_token" };
  }
  if (typeof q.recipient !== "string" || !isAddress(q.recipient)) {
    return { ok: false, reason: "invalid_recipient" };
  }
  const amount = normalizeAmount(q.amount);
  if (amount == null) return { ok: false, reason: "invalid_amount_type" };
  if (amount < 0n) return { ok: false, reason: "negative_amount" };
  if (typeof q.validBeforeUnix !== "number" || !Number.isFinite(q.validBeforeUnix)) {
    return { ok: false, reason: "invalid_validBeforeUnix" };
  }
  if (typeof q.nonce !== "string" || !isHex(q.nonce) || q.nonce.length !== 66) {
    return { ok: false, reason: "invalid_nonce" };
  }

  const quote: PaymentQuote = {
    chainId: q.chainId,
    token: getAddress(q.token),
    recipient: getAddress(q.recipient),
    amount,
    validBeforeUnix: q.validBeforeUnix,
    nonce: q.nonce as `0x${string}`,
  };
  return {
    ok: true,
    value: {
      attemptId: req.attemptId,
      from: getAddress(req.from),
      quote,
      validAfterUnix:
        typeof req.validAfterUnix === "number" ? req.validAfterUnix : undefined,
    },
  };
}

/**
 * Create an isolated signer bound to an injected private key (tests / human arming).
 * Production: PO loads key into a separate process and never passes it through
 * Cursor/LLM/browser/repo.
 */
export function createIsolatedSignerService(input: {
  readonly privateKey: Hex;
  readonly policy: SessionPolicy;
  readonly serviceToken: string;
  readonly getAttemptId: () => string | null;
  readonly requireConsumedAttempt: () => boolean;
}): IsolatedSignerService {
  // Derive account then drop key material from this scope's retained locals.
  const account = privateKeyToAccount(input.privateKey);
  const sessionAddress = getAddress(account.address);
  const policy: SessionPolicy = {
    chainId: input.policy.chainId,
    token: getAddress(input.policy.token),
    recipient: getAddress(input.policy.recipient),
    maxAmount: input.policy.maxAmount,
    expiresAtUnix: input.policy.expiresAtUnix,
    oneShot: true,
  };
  const serviceToken = input.serviceToken;
  const getAttemptId = input.getAttemptId;
  const requireConsumedAttempt = input.requireConsumedAttempt;
  // Intentionally do not retain `input` (would keep privateKey reachable).

  let enabled = true;
  let disabledReason: string | null = null;

  const status = (): IsolatedSignerStatus => ({
    version: EIP3009_ISOLATED_SIGNER_VERSION,
    enabled,
    disabledReason,
    sessionAddress,
    policy,
    exposedMethods: ["signTransferWithAuthorization"],
    forbids: [
      "signMessage",
      "signTypedDataArbitrary",
      "sendTransaction",
      "exportPrivateKey",
      "genericRecovery",
      "automaticFallback",
      "switchWallet",
    ],
  });

  // Hide secrets from Node inspect / accidental console.log of the service.
  Object.defineProperty(status, Symbol.for("nodejs.util.inspect.custom"), {
    value: () => "[IsolatedSignerStatus]",
  });

  const authenticate = (auth: SignerServiceAuth): boolean =>
    tokensEqual(auth?.serviceToken ?? "", serviceToken);

  const disable = (reason: string, auth: SignerServiceAuth): boolean => {
    if (!authenticate(auth)) return false;
    enabled = false;
    disabledReason = reason;
    return true;
  };

  const asConstrainedSigner = (
    auth: SignerServiceAuth,
  ):
    | ConstrainedEip3009Signer
    | { readonly ok: false; readonly reason: string } => {
    if (!authenticate(auth)) {
      return { ok: false, reason: "auth_required" };
    }
    if (!enabled) {
      return {
        ok: false,
        reason: `signer_disabled:${disabledReason ?? "disabled"}`,
      };
    }

    const signer: ConstrainedEip3009Signer = {
      interfaceVersion: EIP3009_SESSION_SIGNER_VERSION,
      exposedMethods: ["signTransferWithAuthorization"],
      async signTransferWithAuthorization(req: SignAuthorizationInput) {
        if (!enabled) {
          return {
            ok: false,
            reason: `signer_disabled:${disabledReason ?? "disabled"}`,
          };
        }
        const sanitized = sanitizeSignAuthorizationInput(req);
        if (!sanitized.ok) return { ok: false, reason: sanitized.reason };
        const clean = sanitized.value;

        if (!requireConsumedAttempt()) {
          return { ok: false, reason: "attempt_not_consumed" };
        }
        if (getAttemptId() !== clean.attemptId) {
          return { ok: false, reason: "attempt_mismatch" };
        }
        const v = validateQuoteAgainstPolicy(policy, clean.quote);
        if (!v.ok) return { ok: false, reason: v.reason };
        if (getAddress(clean.from) !== sessionAddress) {
          return { ok: false, reason: "from_must_be_session_eoa" };
        }
        // Wallet binding: never sign for a different from / never switch account.
        if (getAddress(clean.quote.recipient) !== policy.recipient) {
          return { ok: false, reason: "recipient_mismatch" };
        }

        const message = {
          from: clean.from,
          to: clean.quote.recipient,
          value: clean.quote.amount,
          validAfter: BigInt(clean.validAfterUnix ?? 0),
          validBefore: BigInt(clean.quote.validBeforeUnix),
          nonce: clean.quote.nonce,
        };
        const signature = await account.signTypedData({
          domain: {
            name: usdcEip712DomainName({
              chainId: policy.chainId,
              token: policy.token,
            }),
            version: "2",
            chainId: policy.chainId,
            verifyingContract: policy.token,
          },
          types: {
            TransferWithAuthorization: [
              { name: "from", type: "address" },
              { name: "to", type: "address" },
              { name: "value", type: "uint256" },
              { name: "validAfter", type: "uint256" },
              { name: "validBefore", type: "uint256" },
              { name: "nonce", type: "bytes32" },
            ],
          },
          primaryType: "TransferWithAuthorization",
          message,
        });
        return {
          ok: true,
          signature,
          authorization: {
            from: message.from,
            to: message.to,
            value: message.value.toString(),
            validAfter: message.validAfter.toString(),
            validBefore: message.validBefore.toString(),
            nonce: message.nonce,
          },
        };
      },
    };

    Object.defineProperty(signer, Symbol.for("nodejs.util.inspect.custom"), {
      value: () => "[ConstrainedEip3009Signer]",
    });
    return signer;
  };

  const service: IsolatedSignerService = {
    status,
    authenticate,
    disable,
    asConstrainedSigner,
  };
  Object.defineProperty(service, Symbol.for("nodejs.util.inspect.custom"), {
    value: () => "[IsolatedSignerService]",
  });
  Object.defineProperty(service, "toJSON", {
    value: () => ({
      type: "IsolatedSignerService",
      sessionAddress,
      enabled,
      // never include key material
    }),
  });
  return service;
}

/** PO-facing initialization notes — not executable custody. */
export const PO_SIGNER_INIT_PROCEDURE = {
  status: "DOCUMENTATION_ONLY_NOT_EXECUTED",
  steps: [
    "On an isolated host / separate OS user (not Cursor/cloud agent), generate session EOA offline",
    "Store private key in OS keychain/HSM/0600 file outside the repo — same-UID processes can still read files",
    "Export address-only into AgentHire session product record",
    "Configure AGENTHIRE_EIP3009_STATE_DIR to a gitignored app-support path",
    "Start a single authorized signer process with service token + key injection (prefer Unix socket owned by signer user)",
    "Acquire exclusive instance lock; reject second process",
    "After one-shot complete/uncertain/disable: destroy key material; never reuse",
  ],
  localSecretStorageLimitations: [
    "File-based secrets can be read by any process with the same OS user — chmod 0600 is NOT cross-process isolation from Cursor/LLM tools running as you",
    "No claim of HSM-grade protection for local demo storage",
    "Compromise of the session private key bypasses all application policy",
    "True coding-agent isolation requires a separate OS user, keychain, or out-of-band signer host",
  ],
} as const;

export type { PaymentQuote, SessionPolicy };
