/**
 * D11.4-C — Mock browser wallet + simulated x402 execution (Jambo Sepolia only).
 *
 * Compatibility checkpoint (implemented against installed packages):
 * - @x402/core@2.32.0 + @x402/evm@2.32.0 ExactEvmScheme require EIP-712
 *   `signTypedData` for TransferWithAuthorization (EIP-3009), not a plain
 *   eth_sendTransaction.
 * - Existing buyer path: src/payment/x402-buyer/* with GuardedMockSigner.
 * - Verified Jambo path historically used local operator signing + wire-format
 *   preservation (D9.3-C/D). Browser wallets that expose eth_signTypedData_v4
 *   can supply the same typed-data signature without exporting a private key.
 * - This module never arms real signing, never opens CLOSED_LIVE_EXECUTION_GATE,
 *   and never submits live provider HTTP.
 *
 * OFFLINE_ONLY / MOCK_WALLET / NO_REAL_SIGNING / NO_PAYMENT / NO_RPC
 */

import { CLOSED_LIVE_EXECUTION_GATE } from "../payment/execution-prep/execution-gate.ts";
import {
  MOCK_SIGNER_ADDRESS,
  SYNTHETIC_EIP3009_SIGNATURE,
} from "../payment/x402-buyer/mock-signer.ts";
import type { ApplicationHireView } from "../hiring/application-hire-types.ts";

/** Deterministic non-cryptographic fingerprint for offline mock labels. */
function mockFingerprint(seed: string, size = 24): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, "0");
  const doubled = `${hex}${hex}${hex}${hex}`;
  return doubled.slice(0, size);
}

export const BROWSER_WALLET_MOCK_MODE =
  "D114C_MOCK_BROWSER_WALLET / NO_REAL_SIGNING / NO_LIVE_PAYMENT / GATE_CLOSED" as const;

export const JAMBO_SEPOLIA_CHAIN_ID = 84532 as const;
export const JAMBO_SEPOLIA_CAIP2 = "eip155:84532" as const;

export type MockWalletConnectionState =
  | "unavailable"
  | "disconnected"
  | "connecting"
  | "connected"
  | "wrong-network"
  | "rejected";

export type MockBrowserExecutionPhase =
  | "hire-prepared"
  | "awaiting-payment-approval"
  | "payment-authorization-rejected"
  | "execution-blocked"
  | "request-submitted"
  | "service-response-received"
  | "settlement-unverified"
  | "settlement-verified"
  | "execution-failed"
  | "outcome-unknown";

export type MockWalletSnapshot = {
  readonly available: boolean;
  readonly state: MockWalletConnectionState;
  readonly account: `0x${string}` | null;
  readonly chainId: number | null;
  readonly networkLabel: string | null;
  readonly synthetic: true;
};

export type MockPaymentTerms = {
  readonly providerKey: string;
  readonly endpoint: string;
  readonly network: typeof JAMBO_SEPOLIA_CAIP2;
  readonly asset: string;
  readonly amountAtomic: string;
  readonly amountHuman: string;
  readonly payTo: `0x${string}`;
  readonly scheme: "exact";
  readonly quoteId: string;
  readonly validUntil: string;
  readonly approvalFingerprint: string;
  readonly historicalReuseForbidden: true;
};

export type MockBrowserExecutionResult = {
  readonly mode: typeof BROWSER_WALLET_MOCK_MODE;
  readonly phase: MockBrowserExecutionPhase;
  readonly labeledMock: true;
  readonly liveGateOpen: false;
  readonly paymentReady: false;
  readonly realSigningPerformed: false;
  readonly livePaymentSubmitted: false;
  readonly hireApplicationId: string;
  readonly approvalFingerprint: string | null;
  readonly wallet: MockWalletSnapshot;
  readonly terms: MockPaymentTerms | null;
  readonly mockSignature: `0x${string}` | null;
  readonly mockSettlementTxHash: string | null;
  readonly serviceResponseSummary: string | null;
  readonly notes: readonly string[];
  readonly blockers: readonly string[];
};

export type MockWalletController = {
  readonly snapshot: () => MockWalletSnapshot;
  readonly connect: () => Promise<MockWalletSnapshot>;
  readonly disconnect: () => MockWalletSnapshot;
  readonly setAccount: (account: `0x${string}`) => MockWalletSnapshot;
  readonly setChainId: (chainId: number) => MockWalletSnapshot;
  readonly rejectConnect: () => MockWalletSnapshot;
  readonly simulateTypedDataSign: (args: {
    readonly primaryType: string;
    readonly userApproved: boolean;
  }) => Promise<`0x${string}`>;
};

const DEFAULT_MOCK_ACCOUNT = MOCK_SIGNER_ADDRESS;
const DEFAULT_PAY_TO =
  "0x2222222222222222222222222222222222222222" as `0x${string}`;

function networkLabelFor(chainId: number | null): string | null {
  if (chainId === 84532) return "Base Sepolia";
  if (chainId === 8453) return "Base Mainnet";
  if (chainId == null) return null;
  return `chain:${chainId}`;
}

export function createMockWalletController(options?: {
  readonly available?: boolean;
  readonly account?: `0x${string}`;
  readonly chainId?: number;
}): MockWalletController {
  let available = options?.available !== false;
  let state: MockWalletConnectionState = available
    ? "disconnected"
    : "unavailable";
  let account: `0x${string}` | null = null;
  let chainId: number | null = null;
  const configuredAccount = options?.account ?? DEFAULT_MOCK_ACCOUNT;
  const configuredChainId = options?.chainId ?? JAMBO_SEPOLIA_CHAIN_ID;

  const snapshot = (): MockWalletSnapshot => ({
    available,
    state,
    account,
    chainId,
    networkLabel: networkLabelFor(chainId),
    synthetic: true,
  });

  return {
    snapshot,
    async connect() {
      if (!available) {
        state = "unavailable";
        return snapshot();
      }
      state = "connecting";
      account = configuredAccount;
      chainId = configuredChainId;
      state =
        chainId === JAMBO_SEPOLIA_CHAIN_ID ? "connected" : "wrong-network";
      return snapshot();
    },
    disconnect() {
      account = null;
      chainId = null;
      state = available ? "disconnected" : "unavailable";
      return snapshot();
    },
    setAccount(next) {
      account = next;
      if (state === "connected" || state === "wrong-network") {
        state =
          chainId === JAMBO_SEPOLIA_CHAIN_ID ? "connected" : "wrong-network";
      }
      return snapshot();
    },
    setChainId(next) {
      chainId = next;
      if (account) {
        state =
          next === JAMBO_SEPOLIA_CHAIN_ID ? "connected" : "wrong-network";
      }
      return snapshot();
    },
    rejectConnect() {
      account = null;
      chainId = null;
      state = "rejected";
      return snapshot();
    },
    async simulateTypedDataSign(args) {
      if (state !== "connected" || !account) {
        throw new Error("mock_wallet_not_connected");
      }
      if (chainId !== JAMBO_SEPOLIA_CHAIN_ID) {
        throw new Error("mock_wallet_wrong_network");
      }
      if (!args.userApproved) {
        throw new Error("mock_wallet_signature_rejected");
      }
      if (args.primaryType !== "TransferWithAuthorization") {
        throw new Error("mock_wallet_unsupported_primary_type");
      }
      return SYNTHETIC_EIP3009_SIGNATURE;
    },
  };
}

export function buildMockJamboPaymentTerms(
  view: ApplicationHireView,
): MockPaymentTerms {
  const seed = `${view.applicationHireId}:${view.userRequest}:jambo-mock`;
  const quoteId = `mock-quote:${mockFingerprint(seed, 12)}`;
  const approvalFingerprint = mockFingerprint(
    `${quoteId}:84532:1000:${DEFAULT_PAY_TO}`,
    24,
  );
  return {
    providerKey: view.selectedProviderKey ?? "jambo-base-sepolia",
    endpoint: "https://api.jambo.example/api/demo",
    network: JAMBO_SEPOLIA_CAIP2,
    asset: "USDC",
    amountAtomic: "1000",
    amountHuman: "0.001 USDC",
    payTo: DEFAULT_PAY_TO,
    scheme: "exact",
    quoteId,
    validUntil: "mock-validity-window",
    approvalFingerprint,
    historicalReuseForbidden: true,
  };
}

export type RunMockBrowserExecutionInput = {
  readonly view: ApplicationHireView;
  readonly wallet: MockWalletController;
  readonly userApprovedPayment: boolean;
  readonly allowSignature?: boolean;
  readonly mutateAmountAtomic?: string;
  readonly mutatePayTo?: `0x${string}`;
  readonly forceDuplicate?: boolean;
  readonly consumedFingerprints?: ReadonlySet<string>;
  readonly clientInjectedPaymentReady?: boolean;
  readonly clientInjectedLiveGateOpen?: boolean;
};

/**
 * Simulated browser execution for Jambo Sepolia only.
 * Real gate remains closed; outputs are always labeled mocks.
 */
export async function runMockBrowserJamboExecution(
  input: RunMockBrowserExecutionInput,
): Promise<MockBrowserExecutionResult> {
  const gate = CLOSED_LIVE_EXECUTION_GATE;
  const walletSnap = input.wallet.snapshot();
  const baseNotes = [
    BROWSER_WALLET_MOCK_MODE,
    "Mocked end-to-end workflow — not a verified live transaction",
    "Historical Jambo authorization must not be reused",
    `liveGateOpen=${gate.open}`,
  ];

  if (
    input.view.pathKind !== "jambo-fresh-hire-prep" &&
    input.view.detectedIntent !== "protocol-demo"
  ) {
    return {
      mode: BROWSER_WALLET_MOCK_MODE,
      phase: "execution-blocked",
      labeledMock: true,
      liveGateOpen: false,
      paymentReady: false,
      realSigningPerformed: false,
      livePaymentSubmitted: false,
      hireApplicationId: input.view.applicationHireId,
      approvalFingerprint: null,
      wallet: walletSnap,
      terms: null,
      mockSignature: null,
      mockSettlementTxHash: null,
      serviceResponseSummary: null,
      notes: baseNotes,
      blockers: ["unsupported_provider_for_browser_mock_execution"],
    };
  }

  if (
    input.clientInjectedPaymentReady === true ||
    input.clientInjectedLiveGateOpen === true
  ) {
    return {
      mode: BROWSER_WALLET_MOCK_MODE,
      phase: "execution-blocked",
      labeledMock: true,
      liveGateOpen: false,
      paymentReady: false,
      realSigningPerformed: false,
      livePaymentSubmitted: false,
      hireApplicationId: input.view.applicationHireId,
      approvalFingerprint: null,
      wallet: walletSnap,
      terms: null,
      mockSignature: null,
      mockSettlementTxHash: null,
      serviceResponseSummary: null,
      notes: [
        ...baseNotes,
        "Rejected client-injected paymentReady/liveGateOpen trust flags",
      ],
      blockers: ["client_injected_trust_flags_rejected"],
    };
  }

  if (!walletSnap.available) {
    return {
      mode: BROWSER_WALLET_MOCK_MODE,
      phase: "execution-blocked",
      labeledMock: true,
      liveGateOpen: false,
      paymentReady: false,
      realSigningPerformed: false,
      livePaymentSubmitted: false,
      hireApplicationId: input.view.applicationHireId,
      approvalFingerprint: null,
      wallet: walletSnap,
      terms: null,
      mockSignature: null,
      mockSettlementTxHash: null,
      serviceResponseSummary: null,
      notes: baseNotes,
      blockers: ["wallet_unavailable"],
    };
  }

  if (
    walletSnap.account &&
    (walletSnap.state === "wrong-network" ||
      walletSnap.chainId !== JAMBO_SEPOLIA_CHAIN_ID)
  ) {
    return {
      mode: BROWSER_WALLET_MOCK_MODE,
      phase: "execution-blocked",
      labeledMock: true,
      liveGateOpen: false,
      paymentReady: false,
      realSigningPerformed: false,
      livePaymentSubmitted: false,
      hireApplicationId: input.view.applicationHireId,
      approvalFingerprint: null,
      wallet: walletSnap,
      terms: buildMockJamboPaymentTerms(input.view),
      mockSignature: null,
      mockSettlementTxHash: null,
      serviceResponseSummary: null,
      notes: baseNotes,
      blockers: ["wallet_wrong_network"],
    };
  }

  if (walletSnap.state !== "connected" || !walletSnap.account) {
    return {
      mode: BROWSER_WALLET_MOCK_MODE,
      phase: "awaiting-payment-approval",
      labeledMock: true,
      liveGateOpen: false,
      paymentReady: false,
      realSigningPerformed: false,
      livePaymentSubmitted: false,
      hireApplicationId: input.view.applicationHireId,
      approvalFingerprint: null,
      wallet: walletSnap,
      terms: buildMockJamboPaymentTerms(input.view),
      mockSignature: null,
      mockSettlementTxHash: null,
      serviceResponseSummary: null,
      notes: baseNotes,
      blockers: ["wallet_not_connected"],
    };
  }

  const terms = buildMockJamboPaymentTerms(input.view);
  if (input.mutateAmountAtomic || input.mutatePayTo) {
    return {
      mode: BROWSER_WALLET_MOCK_MODE,
      phase: "execution-blocked",
      labeledMock: true,
      liveGateOpen: false,
      paymentReady: false,
      realSigningPerformed: false,
      livePaymentSubmitted: false,
      hireApplicationId: input.view.applicationHireId,
      approvalFingerprint: terms.approvalFingerprint,
      wallet: walletSnap,
      terms: {
        ...terms,
        amountAtomic: input.mutateAmountAtomic ?? terms.amountAtomic,
        payTo: input.mutatePayTo ?? terms.payTo,
      },
      mockSignature: null,
      mockSettlementTxHash: null,
      serviceResponseSummary: null,
      notes: [...baseNotes, "Stale or modified quote/payment terms rejected"],
      blockers: ["quote_or_payment_terms_modified"],
    };
  }

  if (
    input.consumedFingerprints?.has(terms.approvalFingerprint) ||
    input.forceDuplicate
  ) {
    return {
      mode: BROWSER_WALLET_MOCK_MODE,
      phase: "execution-blocked",
      labeledMock: true,
      liveGateOpen: false,
      paymentReady: false,
      realSigningPerformed: false,
      livePaymentSubmitted: false,
      hireApplicationId: input.view.applicationHireId,
      approvalFingerprint: terms.approvalFingerprint,
      wallet: walletSnap,
      terms,
      mockSignature: null,
      mockSettlementTxHash: null,
      serviceResponseSummary: null,
      notes: [...baseNotes, "Duplicate execution attempt blocked"],
      blockers: ["duplicate_execution_attempt"],
    };
  }

  if (!input.userApprovedPayment) {
    return {
      mode: BROWSER_WALLET_MOCK_MODE,
      phase: "awaiting-payment-approval",
      labeledMock: true,
      liveGateOpen: false,
      paymentReady: false,
      realSigningPerformed: false,
      livePaymentSubmitted: false,
      hireApplicationId: input.view.applicationHireId,
      approvalFingerprint: terms.approvalFingerprint,
      wallet: walletSnap,
      terms,
      mockSignature: null,
      mockSettlementTxHash: null,
      serviceResponseSummary: null,
      notes: baseNotes,
      blockers: ["explicit_user_approval_required"],
    };
  }

  if (input.allowSignature === false) {
    return {
      mode: BROWSER_WALLET_MOCK_MODE,
      phase: "payment-authorization-rejected",
      labeledMock: true,
      liveGateOpen: false,
      paymentReady: false,
      realSigningPerformed: false,
      livePaymentSubmitted: false,
      hireApplicationId: input.view.applicationHireId,
      approvalFingerprint: terms.approvalFingerprint,
      wallet: walletSnap,
      terms,
      mockSignature: null,
      mockSettlementTxHash: null,
      serviceResponseSummary: null,
      notes: baseNotes,
      blockers: ["wallet_signature_rejected"],
    };
  }

  // Real gate must stay closed — mock path never consults a live buyer.
  if (gate.open || gate.livePaymentAuthorized || gate.realSigningAuthorized) {
    return {
      mode: BROWSER_WALLET_MOCK_MODE,
      phase: "execution-blocked",
      labeledMock: true,
      liveGateOpen: false,
      paymentReady: false,
      realSigningPerformed: false,
      livePaymentSubmitted: false,
      hireApplicationId: input.view.applicationHireId,
      approvalFingerprint: terms.approvalFingerprint,
      wallet: walletSnap,
      terms,
      mockSignature: null,
      mockSettlementTxHash: null,
      serviceResponseSummary: null,
      notes: [...baseNotes, "Refusing to continue while live gate appears open"],
      blockers: ["live_gate_must_remain_closed"],
    };
  }

  let mockSignature: `0x${string}`;
  try {
    mockSignature = await input.wallet.simulateTypedDataSign({
      primaryType: "TransferWithAuthorization",
      userApproved: true,
    });
  } catch (err) {
    return {
      mode: BROWSER_WALLET_MOCK_MODE,
      phase: "payment-authorization-rejected",
      labeledMock: true,
      liveGateOpen: false,
      paymentReady: false,
      realSigningPerformed: false,
      livePaymentSubmitted: false,
      hireApplicationId: input.view.applicationHireId,
      approvalFingerprint: terms.approvalFingerprint,
      wallet: input.wallet.snapshot(),
      terms,
      mockSignature: null,
      mockSettlementTxHash: null,
      serviceResponseSummary: null,
      notes: baseNotes,
      blockers: [
        err instanceof Error ? err.message : "mock_wallet_signature_failed",
      ],
    };
  }

  const mockSettlementTxHash = `0xmock${mockFingerprint(
    `${terms.approvalFingerprint}:${mockSignature}`,
    60,
  )}`;

  return {
    mode: BROWSER_WALLET_MOCK_MODE,
    phase: "settlement-verified",
    labeledMock: true,
    liveGateOpen: false,
    paymentReady: false,
    realSigningPerformed: false,
    livePaymentSubmitted: false,
    hireApplicationId: input.view.applicationHireId,
    approvalFingerprint: terms.approvalFingerprint,
    wallet: input.wallet.snapshot(),
    terms,
    mockSignature,
    mockSettlementTxHash,
    serviceResponseSummary:
      "Mock Jambo protocol-demo response accepted for the original hire (simulated).",
    notes: [
      ...baseNotes,
      "Mock typed-data signature produced (synthetic; not settlement-eligible)",
      "Mock x402 request + settlement verification completed offline",
      "Distinct from historical verified Jambo transaction evidence",
    ],
    blockers: [],
  };
}
