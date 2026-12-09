/**
 * D14.2 / D14.3 — shared payment mode + spending policy types.
 * LOCAL_CHAIN / NO_LIVE_PAYMENT default.
 */

export const AUTONOMOUS_PAYMENT_ENGINE_VERSION =
  "d142-autonomous-payment-engine@1" as const;

export type PaymentAuthorizationMode =
  | "manualApproval"
  | "delegatedPolicy"
  /** Distinct operational EIP-3009 session mode — NOT ERC-7710 contract ceilings. */
  | "eip3009Session";

export type SpendingPolicyBudgetKind =
  | "periodic"
  | "periodic-erc7710-lab"
  | "lifetime-local-demo"
  | "eip3009-session-operational";

export type SpendingPolicyView = {
  readonly policyId: `0x${string}`;
  readonly owner: `0x${string}`;
  readonly delegate: `0x${string}`;
  readonly asset: `0x${string}`;
  readonly allowedPayTo: `0x${string}`;
  readonly maxPerPaymentAtomic: string;
  /** Lifetime ceiling (local demo) OR period amount (periodic) depending on budgetKind. */
  readonly aggregateCeilingAtomic: string;
  readonly spentAtomic: string;
  readonly remainingAtomic: string;
  readonly expiresAt: number;
  readonly active: boolean;
  readonly chainId: number;
  readonly managerAddress: `0x${string}`;
  readonly label: "Local demo — contract-enforced spending policy";
  /** D15.3-C1 presentation metadata (optional for back-compat stored prefs). */
  readonly budgetKind?: SpendingPolicyBudgetKind;
  readonly presentationStatus?: string;
  readonly pendingConfirmation?: boolean;
  readonly periodDurationSeconds?: number | null;
  readonly periodAmountAtomic?: string | null;
  readonly periodStartUnix?: number | null;
  readonly spentInCurrentPeriodAtomic?: string | null;
  readonly remainingAvailability?: "verified" | "unavailable";
  readonly remainingAvailabilityReason?: string | null;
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
