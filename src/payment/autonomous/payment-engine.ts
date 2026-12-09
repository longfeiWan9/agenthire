/**
 * D14.2 / D14.3 — Shared payment engine: manualApproval + delegatedPolicy.
 *
 * Mode isolation: no auto-fallback between modes.
 * Live Mainnet payment remains CLOSED. Local delegated path is labeled demo.
 */

import { getAddress, type Hex } from "viem";
import {
  resolveManualPaymentPolicy,
  type ManualPaymentPolicy,
} from "../execution-prep/manual-payment-policy.ts";
import {
  redeemDelegatedPayment,
  type LocalChainHandles,
} from "./local-chain.ts";
import {
  AUTONOMOUS_PAYMENT_ENGINE_VERSION,
  type AutonomousEngineModeState,
  type PaymentAuthorizationMode,
  type SpendingPolicyView,
} from "./types.ts";

export type PaymentEngineRequest = {
  readonly mode: PaymentAuthorizationMode;
  readonly hireId: string;
  readonly amountAtomic: bigint;
  readonly payTo?: `0x${string}`;
};

export type PaymentEngineResult =
  | {
      readonly ok: true;
      readonly mode: PaymentAuthorizationMode;
      readonly hireId: string;
      readonly amountAtomic: string;
      readonly txHash: string | null;
      readonly remainingAfter: string | null;
      readonly livePayment: false;
      readonly label: string;
    }
  | {
      readonly ok: false;
      readonly mode: PaymentAuthorizationMode;
      readonly hireId: string;
      readonly reason: string;
      readonly errorName: string;
      readonly remainingAfter: string | null;
      readonly livePayment: false;
    };

export type PaymentEngine = {
  readonly version: typeof AUTONOMOUS_PAYMENT_ENGINE_VERSION;
  getModeState(): AutonomousEngineModeState;
  setAuthorizationMode(mode: PaymentAuthorizationMode): AutonomousEngineModeState;
  bindLocalPolicy(policy: SpendingPolicyView): AutonomousEngineModeState;
  clearLocalPolicy(): AutonomousEngineModeState;
  execute(
    request: PaymentEngineRequest,
    handles?: LocalChainHandles | null,
  ): Promise<PaymentEngineResult>;
};

type EngineInternal = {
  authorizationMode: PaymentAuthorizationMode;
  policy: SpendingPolicyView | null;
};

function blockedReason(
  state: EngineInternal,
  manual: ManualPaymentPolicy,
): string | null {
  if (state.authorizationMode === "manualApproval") {
    if (!manual.executionEnabled) {
      return "Manual paid execution unavailable (policy off / live gate closed). Unpaid quotes may still load.";
    }
    return null;
  }
  if (state.authorizationMode === "eip3009Session") {
    // Session readiness is tracked by the EIP-3009 durable ledger, not the
    // lifetime Anvil spending-policy snapshot.
    return null;
  }
  if (!state.policy) {
    return "Autonomous mode selected but no local spending policy is armed.";
  }
  if (!state.policy.active) {
    return "Spending policy revoked or inactive.";
  }
  if (state.policy.expiresAt * 1000 <= Date.now()) {
    return "Spending policy expired.";
  }
  if (BigInt(state.policy.remainingAtomic) <= 0n) {
    return "Spending policy aggregate ceiling exhausted.";
  }
  return null;
}

export function createPaymentEngine(options?: {
  readonly initialMode?: PaymentAuthorizationMode;
  readonly evidenceDir?: string;
}): PaymentEngine {
  const internal: EngineInternal = {
    authorizationMode: options?.initialMode ?? "manualApproval",
    policy: null,
  };

  const api: PaymentEngine = {
    version: AUTONOMOUS_PAYMENT_ENGINE_VERSION,

    getModeState() {
      const manual = resolveManualPaymentPolicy(process.env, {
        evidenceDir: options?.evidenceDir,
      });
      return {
        version: AUTONOMOUS_PAYMENT_ENGINE_VERSION,
        authorizationMode: internal.authorizationMode,
        liveNetworkPaymentEnabled: false,
        optionBActive: false,
        localDemo: true,
        policy: internal.policy,
        blockedReason: blockedReason(internal, manual),
      };
    },

    setAuthorizationMode(mode) {
      // Explicit mode switch only — never auto-fallback.
      internal.authorizationMode = mode;
      return api.getModeState();
    },

    bindLocalPolicy(policy) {
      internal.policy = policy;
      return api.getModeState();
    },

    clearLocalPolicy() {
      internal.policy = null;
      return api.getModeState();
    },

    async execute(request, handles = null) {
      if (request.mode !== internal.authorizationMode) {
        return {
          ok: false,
          mode: request.mode,
          hireId: request.hireId,
          reason: `engine mode is ${internal.authorizationMode}; request mode ${request.mode} rejected (no auto-fallback)`,
          errorName: "ModeIsolation",
          remainingAfter: internal.policy?.remainingAtomic ?? null,
          livePayment: false,
        };
      }

      if (request.mode === "manualApproval") {
        const manual = resolveManualPaymentPolicy(process.env, {
          evidenceDir: options?.evidenceDir,
        });
        // D14.2 local slice never opens live Mainnet. Manual path stays on
        // existing D14.1 orchestration; this engine refuses live settlement.
        if (manual.liveNetworkPaymentEnabled) {
          return {
            ok: false,
            mode: "manualApproval",
            hireId: request.hireId,
            reason:
              "D14.2 engine refuses live Mainnet manual settlement (live gates CLOSED for this slice)",
            errorName: "LiveGateClosed",
            remainingAfter: null,
            livePayment: false,
          };
        }
        return {
          ok: false,
          mode: "manualApproval",
          hireId: request.hireId,
          reason:
            "manualApproval settlements continue via D14.1 browser EIP-1193 path — not this local delegated engine",
          errorName: "UseManualBrowserPath",
          remainingAfter: null,
          livePayment: false,
        };
      }

      if (request.mode === "eip3009Session") {
        return {
          ok: false,
          mode: "eip3009Session",
          hireId: request.hireId,
          reason:
            "eip3009Session settlements use prepareAutonomousEip3009SessionHire — not the Anvil delegated redeem engine (no auto-fallback to ERC-7710)",
          errorName: "UseEip3009SessionRuntime",
          remainingAfter: null,
          livePayment: false,
        };
      }

      // delegatedPolicy (lifetime Anvil / ERC-7710 lab path via other actions)
      if (!internal.policy) {
        return {
          ok: false,
          mode: "delegatedPolicy",
          hireId: request.hireId,
          reason: "no spending policy bound",
          errorName: "PolicyMissing",
          remainingAfter: null,
          livePayment: false,
        };
      }
      if (!handles) {
        return {
          ok: false,
          mode: "delegatedPolicy",
          hireId: request.hireId,
          reason: "local chain handles required for delegatedPolicy",
          errorName: "LocalChainRequired",
          remainingAfter: internal.policy.remainingAtomic,
          livePayment: false,
        };
      }
      if (request.amountAtomic > BigInt(internal.policy.maxPerPaymentAtomic)) {
        return {
          ok: false,
          mode: "delegatedPolicy",
          hireId: request.hireId,
          reason: "amount exceeds per-payment ceiling (precheck; contract also enforces)",
          errorName: "PerPaymentExceeded",
          remainingAfter: internal.policy.remainingAtomic,
          livePayment: false,
        };
      }

      const result = await redeemDelegatedPayment(handles, {
        policyId: internal.policy.policyId as Hex,
        amountAtomic: request.amountAtomic,
        payTo: request.payTo
          ? getAddress(request.payTo)
          : (internal.policy.allowedPayTo as `0x${string}`),
      });

      if (!result.ok) {
        return {
          ok: false,
          mode: "delegatedPolicy",
          hireId: request.hireId,
          reason: result.message,
          errorName: result.errorName,
          remainingAfter: result.remainingAfter,
          livePayment: false,
        };
      }

      // Refresh bound policy snapshot from chain remaining.
      internal.policy = {
        ...internal.policy,
        spentAtomic: result.spentAfter,
        remainingAtomic: result.remainingAfter,
      };

      return {
        ok: true,
        mode: "delegatedPolicy",
        hireId: request.hireId,
        amountAtomic: request.amountAtomic.toString(),
        txHash: result.txHash,
        remainingAfter: result.remainingAfter,
        livePayment: false,
        label: "Local demo — autonomous delegatedPolicy redeem",
      };
    },
  };

  return api;
}

/** Process-wide engine for server actions / UI (local demo state). */
let sharedEngine: PaymentEngine | null = null;

export function getSharedPaymentEngine(): PaymentEngine {
  if (!sharedEngine) {
    sharedEngine = createPaymentEngine();
  }
  return sharedEngine;
}

export function resetSharedPaymentEngineForTests(): void {
  sharedEngine = createPaymentEngine();
}
