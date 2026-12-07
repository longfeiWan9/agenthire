/**
 * D14.2 / D14.3 — shared payment mode + spending policy types.
 * LOCAL_CHAIN / NO_LIVE_PAYMENT default.
 */

export const AUTONOMOUS_PAYMENT_ENGINE_VERSION =
  "d142-autonomous-payment-engine@1" as const;

export type PaymentAuthorizationMode =
  | "manualApproval"
  | "delegatedPolicy";

export type SpendingPolicyView = {
  readonly policyId: `0x${string}`;
  readonly owner: `0x${string}`;
  readonly delegate: `0x${string}`;
  readonly asset: `0x${string}`;
  readonly allowedPayTo: `0x${string}`;
  readonly maxPerPaymentAtomic: string;
  readonly aggregateCeilingAtomic: string;
  readonly spentAtomic: string;
  readonly remainingAtomic: string;
  readonly expiresAt: number;
  readonly active: boolean;
  readonly chainId: number;
  readonly managerAddress: `0x${string}`;
  readonly label: "Local demo — contract-enforced spending policy";
};

export type AutonomousEngineModeState = {
  readonly version: typeof AUTONOMOUS_PAYMENT_ENGINE_VERSION;
  readonly authorizationMode: PaymentAuthorizationMode;
  readonly liveNetworkPaymentEnabled: false;
  readonly optionBActive: false;
  readonly localDemo: true;
  readonly policy: SpendingPolicyView | null;
  readonly blockedReason: string | null;
};
