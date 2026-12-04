/**
 * D12.1 — Browser EIP-1193 typed-data signer backend (Architecture A).
 *
 * Implements OperatorSignerBackend via eth_signTypedData_v4 only.
 * Must be composed with createOperatorControlledSignerAdapter /
 * createGuardedBrowserTypedDataSigner so CLOSED_LIVE_EXECUTION_GATE prevents
 * the provider from ever receiving a payment sign request.
 *
 * No private keys. No eth_sendTransaction. No autonomous signing.
 * NO_REAL_WALLET_SIGNING / NO_PAYMENT / GATE_CLOSED by default.
 */

import { getAddress, isAddressEqual } from "viem";
import type { Eip1193Provider } from "../../ui/browser-wallet-eip1193.ts";
import { JAMBO_SEPOLIA_CHAIN_ID } from "../../ui/browser-wallet-eip1193.ts";
import type { PinnedPaymentOffer } from "../x402-buyer/types.ts";
import {
  CLOSED_LIVE_EXECUTION_GATE,
  type LiveExecutionGate,
} from "./execution-gate.ts";
import {
  createOperatorControlledSignerAdapter,
  GuardedSignerAdapterError,
  validateEip3009TypedDataForPin,
  type GuardedSignerAdapter,
  type OperatorSignerBackend,
  type TypedDataSignRequest,
} from "./guarded-signer-adapter.ts";

export type BrowserTypedDataSignerBackend = OperatorSignerBackend & {
  readonly kind: "browser-eip1193";
  readonly expectedChainId: number;
  readonly getBoundChainId: () => number | null;
  /** Test/observability — count of eth_signTypedData_v4 attempts that reached the provider. */
  readonly providerSignInvocations: () => number;
};

export class BrowserTypedDataSignerError extends Error {
  readonly code:
    | "PROVIDER_MISSING"
    | "ACCOUNT_MISMATCH"
    | "CHAIN_MISMATCH"
    | "UNSUPPORTED_PRIMARY_TYPE"
    | "SERIALIZE_FAILED"
    | "PROVIDER_REJECTED"
    | "INVALID_SIGNATURE";
  constructor(
    code: BrowserTypedDataSignerError["code"],
    message: string,
  ) {
    super(message);
    this.name = "BrowserTypedDataSignerError";
    this.code = code;
  }
}

const EIP712_DOMAIN_TYPES = [
  { name: "name", type: "string" },
  { name: "version", type: "string" },
  { name: "chainId", type: "uint256" },
  { name: "verifyingContract", type: "address" },
] as const;

function uint256ToDecimalString(value: unknown, field: string): string {
  if (typeof value === "bigint") return value.toString(10);
  if (typeof value === "number" && Number.isFinite(value)) {
    return BigInt(value).toString(10);
  }
  if (typeof value === "string" && value.trim() !== "") {
    // Reject hex for uint256 wallet JSON — MetaMask treats decimal strings.
    if (/^0x/i.test(value)) {
      return BigInt(value).toString(10);
    }
    return BigInt(value).toString(10);
  }
  throw new BrowserTypedDataSignerError(
    "SERIALIZE_FAILED",
    `cannot serialize ${field} as uint256 decimal string`,
  );
}

/**
 * Bigint-safe JSON for eth_signTypedData_v4 params[1].
 *
 * D12.3-B2-Fix: MetaMask / most EIP-1193 wallets expect:
 * - explicit EIP712Domain in types
 * - domain.chainId as a Number (not a string)
 * - uint256 message fields as decimal strings
 * - checksummed addresses
 * Digests must still match server-side normalizeEip712TypedDataForVerify.
 */
export function serializeTypedDataForEip1193(
  request: TypedDataSignRequest,
): string {
  try {
    if (request.primaryType !== "TransferWithAuthorization") {
      throw new BrowserTypedDataSignerError(
        "UNSUPPORTED_PRIMARY_TYPE",
        `serialize refuses primaryType ${String(request.primaryType)}`,
      );
    }
    const transferTypes = request.types.TransferWithAuthorization;
    if (!Array.isArray(transferTypes) || transferTypes.length === 0) {
      throw new BrowserTypedDataSignerError(
        "SERIALIZE_FAILED",
        "TransferWithAuthorization types missing",
      );
    }
    const chainIdNum = Number(request.domain.chainId);
    if (!Number.isFinite(chainIdNum)) {
      throw new BrowserTypedDataSignerError(
        "SERIALIZE_FAILED",
        "domain.chainId is not numeric",
      );
    }
    const payload = {
      types: {
        EIP712Domain: EIP712_DOMAIN_TYPES.map((t) => ({ ...t })),
        TransferWithAuthorization: transferTypes.map((t) => ({
          name: String((t as { name: string }).name),
          type: String((t as { type: string }).type),
        })),
      },
      primaryType: "TransferWithAuthorization" as const,
      domain: {
        name: String(request.domain.name ?? ""),
        version: String(request.domain.version ?? ""),
        chainId: chainIdNum,
        verifyingContract: getAddress(
          String(request.domain.verifyingContract ?? "0x0"),
        ),
      },
      message: {
        from: getAddress(String(request.message.from ?? "0x0")),
        to: getAddress(String(request.message.to ?? "0x0")),
        value: uint256ToDecimalString(request.message.value, "value"),
        validAfter: uint256ToDecimalString(
          request.message.validAfter,
          "validAfter",
        ),
        validBefore: uint256ToDecimalString(
          request.message.validBefore,
          "validBefore",
        ),
        nonce: String(request.message.nonce ?? "0x"),
      },
    };
    return JSON.stringify(payload);
  } catch (err) {
    if (err instanceof BrowserTypedDataSignerError) throw err;
    throw new BrowserTypedDataSignerError(
      "SERIALIZE_FAILED",
      `typed-data serialize failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function createBrowserTypedDataSignerBackend(options: {
  readonly provider: Eip1193Provider;
  readonly address: `0x${string}`;
  readonly expectedChainId?: number;
  readonly getBoundChainId: () => number | null;
}): BrowserTypedDataSignerBackend {
  const address = getAddress(options.address) as `0x${string}`;
  const expectedChainId = options.expectedChainId ?? JAMBO_SEPOLIA_CHAIN_ID;
  let providerSignInvocations = 0;

  return {
    kind: "browser-eip1193",
    address,
    expectedChainId,
    getBoundChainId: options.getBoundChainId,
    providerSignInvocations: () => providerSignInvocations,
    async signTypedData(request) {
      if (request.primaryType !== "TransferWithAuthorization") {
        throw new BrowserTypedDataSignerError(
          "UNSUPPORTED_PRIMARY_TYPE",
          `browser signer refuses primaryType ${request.primaryType}`,
        );
      }

      const boundChainId = options.getBoundChainId();
      if (boundChainId !== expectedChainId) {
        throw new BrowserTypedDataSignerError(
          "CHAIN_MISMATCH",
          `bound chainId ${String(boundChainId)} ≠ expected ${expectedChainId}`,
        );
      }
      if (Number(request.domain.chainId) !== expectedChainId) {
        throw new BrowserTypedDataSignerError(
          "CHAIN_MISMATCH",
          `typed-data domain.chainId ≠ expected ${expectedChainId}`,
        );
      }

      const fromRaw = request.message.from;
      if (fromRaw != null) {
        if (
          !isAddressEqual(
            getAddress(String(fromRaw)),
            getAddress(address),
          )
        ) {
          throw new BrowserTypedDataSignerError(
            "ACCOUNT_MISMATCH",
            "typed-data message.from ≠ bound wallet account",
          );
        }
      }

      const payload = serializeTypedDataForEip1193(request);
      providerSignInvocations += 1;
      let raw: unknown;
      try {
        raw = await options.provider.request({
          method: "eth_signTypedData_v4",
          params: [address, payload],
        });
      } catch (err) {
        throw new BrowserTypedDataSignerError(
          "PROVIDER_REJECTED",
          err instanceof Error ? err.message : "wallet_signature_rejected",
        );
      }

      if (typeof raw !== "string" || !/^0x[0-9a-fA-F]+$/.test(raw)) {
        throw new BrowserTypedDataSignerError(
          "INVALID_SIGNATURE",
          "provider returned non-hex signature",
        );
      }
      return raw as `0x${string}`;
    },
  };
}

export type BrowserSigningAvailability = {
  readonly canPromptWallet: boolean;
  readonly liveGateOpen: false | true;
  readonly paymentReady: false;
  readonly optionBActive: false | true;
  readonly reason: string;
  readonly code:
    | "GATE_CLOSED"
    | "WALLET_NOT_READY"
    | "WRONG_NETWORK"
    | "READY_BUT_D121_NO_SIGN"
    | "READY_BUT_OFFLINE_SYNTHETIC_ONLY"
    | "READY";
};

/**
 * UI/helper assessment — connection never implies paid-ready.
 * While default gate is closed, canPromptWallet is always false for real wallets.
 * D12.2 offline synthetic bridge is a separate server path (not this real prompt).
 */
export function assessBrowserPaymentSigningAvailability(input: {
  readonly gate?: LiveExecutionGate;
  readonly walletConnected: boolean;
  /** @deprecated Prefer boundNetworkReady */
  readonly jamboNetworkReady?: boolean;
  /** Connected on server-bound experiment chainId (8453 or 84532). */
  readonly boundNetworkReady?: boolean;
  readonly requiredChainId?: number;
  /**
   * Only for explicitly authorized live prompts (D12.3+). D12.2 keeps this false
   * so real eth_signTypedData_v4 is never requested from product UI.
   */
  readonly allowProviderPrompt?: boolean;
}): BrowserSigningAvailability {
  const gate = input.gate ?? CLOSED_LIVE_EXECUTION_GATE;
  const networkReady =
    input.boundNetworkReady === true || input.jamboNetworkReady === true;
  if (!gate.open || gate.realSigningAuthorized !== true) {
    return {
      canPromptWallet: false,
      liveGateOpen: false,
      paymentReady: false,
      optionBActive: gate.optionBActive,
      reason:
        "Signing unavailable — live execution gate is closed (D12.2 offline synthetic bridge only; no real wallet pay)",
      code: "GATE_CLOSED",
    };
  }
  if (!input.walletConnected) {
    return {
      canPromptWallet: false,
      liveGateOpen: gate.open,
      paymentReady: false,
      optionBActive: gate.optionBActive,
      reason: "Wallet not connected",
      code: "WALLET_NOT_READY",
    };
  }
  if (!networkReady) {
    const chain = input.requiredChainId ?? 84532;
    return {
      canPromptWallet: false,
      liveGateOpen: gate.open,
      paymentReady: false,
      optionBActive: gate.optionBActive,
      reason: `Wrong network — switch wallet to chain ${chain} (AgentHire will not auto-switch)`,
      code: "WRONG_NETWORK",
    };
  }
  // Even with an open gate object in tests, product UI must not prompt unless explicitly allowed.
  if (input.allowProviderPrompt !== true) {
    return {
      canPromptWallet: false,
      liveGateOpen: gate.open,
      paymentReady: false,
      optionBActive: gate.optionBActive,
      reason:
        "D12.2 refuses real provider payment sign prompts (SYNTHETIC_SIGNER_ONLY / NO_REAL_WALLET_SIGNING)",
      code: "READY_BUT_OFFLINE_SYNTHETIC_ONLY",
    };
  }
  return {
    canPromptWallet: true,
    liveGateOpen: gate.open,
    paymentReady: false,
    optionBActive: gate.optionBActive,
    reason: "Guarded signer may prompt wallet (D12.3+ only when authorized)",
    code: "READY",
  };
}

/**
 * Guarded browser signer: EIP-3009 pin validation + gate check happen BEFORE
 * any eth_signTypedData_v4 reaches the provider.
 */
export function createGuardedBrowserTypedDataSigner(options: {
  readonly pinned: PinnedPaymentOffer;
  readonly backend: BrowserTypedDataSignerBackend;
  readonly gate?: LiveExecutionGate;
  readonly expectedPayer?: `0x${string}`;
}): GuardedSignerAdapter {
  const gate = options.gate ?? CLOSED_LIVE_EXECUTION_GATE;
  const inner = createOperatorControlledSignerAdapter({
    pinned: options.pinned,
    backend: options.backend,
    gate,
  });

  return {
    kind: "operator-controlled",
    address: options.backend.address,
    get realSigningEnabled() {
      return inner.realSigningEnabled;
    },
    settlementEligible: false,
    async signTypedData(request) {
      // Fail closed on payer binding before provider prompt.
      if (options.expectedPayer) {
        if (
          !isAddressEqual(
            getAddress(options.backend.address),
            getAddress(options.expectedPayer),
          )
        ) {
          throw new GuardedSignerAdapterError(
            "TYPED_DATA_MISMATCH",
            "browser signer address ≠ expected payer",
          );
        }
      }
      if (request.message.from != null) {
        if (
          !isAddressEqual(
            getAddress(String(request.message.from)),
            getAddress(options.backend.address),
          )
        ) {
          throw new GuardedSignerAdapterError(
            "TYPED_DATA_MISMATCH",
            "message.from ≠ browser signer address",
          );
        }
      }
      // validateEip3009 + GATE_CLOSED inside inner — provider not called when closed.
      validateEip3009TypedDataForPin(options.pinned, request);
      return inner.signTypedData(request);
    },
  };
}
