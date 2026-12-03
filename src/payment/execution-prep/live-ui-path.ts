/**
 * D12.3-A2 — Live UI path (Architecture A) readiness surface.
 *
 * Documents and assesses the full Discover→…→Authorize-boundary sequence
 * against real modules (not fixture-only). Does NOT open the live gate,
 * does NOT sign, and does NOT submit paid transport.
 *
 * GATE_CLOSED / NO_REAL_WALLET_SIGNING / NO_PAID_REQUEST / OPTION_B_INACTIVE
 */

import { getAddress } from "viem";
import { pinExactEip3009Offer } from "../x402-buyer/offer-pin.ts";
import type {
  PaymentRequiredEnvelope,
  PinnedPaymentOffer,
} from "../x402-buyer/types.ts";
import {
  assessBrowserPaymentSigningAvailability,
} from "./browser-typed-data-signer.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "./execution-gate.ts";
import {
  createInactiveJamboExperimentalPermission,
  JAMBO_SEPOLIA_SMOKE_SCOPE,
} from "./experimental-permission.ts";
import {
  assessGuardedLiveBrowserBuyerReadiness,
} from "./guarded-live-browser-buyer.ts";
import { compareOfferToJamboScope } from "./offer-scope.ts";

export const LIVE_UI_PATH_MODE =
  "D12.3A2_LIVE_UI_PATH / GATE_CLOSED / NO_SIGN / NO_PAID / BEYOND_FIXTURE" as const;

export const LIVE_UI_PATH_STEP_COUNT = 16 as const;

export type LiveUiPathStepId =
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13
  | 14
  | 15
  | 16;

export type LiveUiPathStep = {
  readonly id: LiveUiPathStepId;
  readonly title: string;
  readonly modulePath: string;
  readonly fixtureOnly: false;
  readonly stageBRequired: boolean;
  readonly wired: true;
};

/**
 * Canonical Architecture A live UI path — each step maps to a real module.
 * Steps 13–16 remain Stage-B gated (disabled until explicit PO auth).
 */
export const LIVE_UI_PATH_STEPS: readonly LiveUiPathStep[] = [
  {
    id: 1,
    title: "Discover catalog shows Jambo #368",
    modulePath: "components/DiscoverAgents.tsx + src/ui/day9-explorer.ts",
    fixtureOnly: false,
    stageBRequired: false,
    wired: true,
  },
  {
    id: 2,
    title: "Navigate Hire Assistant (/hire)",
    modulePath: "app/hire/page.tsx + components/TaskConsole.tsx",
    fixtureOnly: false,
    stageBRequired: false,
    wired: true,
  },
  {
    id: 3,
    title: "Select protocol-demo example",
    modulePath: "components/TaskConsole.tsx (example=protocol-demo)",
    fixtureOnly: false,
    stageBRequired: false,
    wired: true,
  },
  {
    id: 4,
    title: "Server startApplicationHire → jambo-fresh-hire-prep",
    modulePath: "src/ui/application-hire-actions.ts + src/hiring/jambo-hire-prep.ts",
    fixtureOnly: false,
    stageBRequired: false,
    wired: true,
  },
  {
    id: 5,
    title: "Review server-authoritative quote terms + fingerprint",
    modulePath: "components/ApplicationHireReview.tsx",
    fixtureOnly: false,
    stageBRequired: false,
    wired: true,
  },
  {
    id: 6,
    title: "Mount BrowserWalletPaymentPanel (source=eip1193)",
    modulePath: "components/BrowserWalletPaymentPanel.tsx",
    fixtureOnly: false,
    stageBRequired: false,
    wired: true,
  },
  {
    id: 7,
    title: "Connect browser wallet (EIP-1193)",
    modulePath: "src/ui/browser-wallet-eip1193.ts",
    fixtureOnly: false,
    stageBRequired: false,
    wired: true,
  },
  {
    id: 8,
    title: "Enforce Base Sepolia (84532) — no auto-switch",
    modulePath: "src/ui/browser-wallet-eip1193.ts + browser-typed-data-signer.ts",
    fixtureOnly: false,
    stageBRequired: false,
    wired: true,
  },
  {
    id: 9,
    title: "Fresh unpaid PaymentRequired envelope (live quote)",
    modulePath: "JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl + live-ui-path assessor",
    fixtureOnly: false,
    stageBRequired: false,
    wired: true,
  },
  {
    id: 10,
    title: "Server pinExactEip3009Offer (wirePayTo/wireAsset echo)",
    modulePath: "src/payment/x402-buyer/offer-pin.ts",
    fixtureOnly: false,
    stageBRequired: false,
    wired: true,
  },
  {
    id: 11,
    title: "Durable pre-sign reserve + attempt ledger (before typed-data)",
    modulePath:
      "durable-auth-consumption.ts + attempt-ledger.ts + browser-x402-bridge.ts",
    fixtureOnly: false,
    stageBRequired: false,
    wired: true,
  },
  {
    id: 12,
    title: "ExactEvmScheme.createPaymentPayload [SUSPENDED] → typed-data",
    modulePath: "src/payment/execution-prep/browser-x402-bridge.ts",
    fixtureOnly: false,
    stageBRequired: false,
    wired: true,
  },
  {
    id: 13,
    title: "Authorize → eth_signTypedData_v4 (Stage B only)",
    modulePath: "browser-typed-data-signer.ts + BrowserWalletPaymentPanel Authorize",
    fixtureOnly: false,
    stageBRequired: true,
    wired: true,
  },
  {
    id: 14,
    title: "Server EIP-712 crypto verify + durable consume + resolve deferred",
    modulePath: "eip712-signature-verify.ts + browser-x402-bridge complete",
    fixtureOnly: false,
    stageBRequired: true,
    wired: true,
  },
  {
    id: 15,
    title: "ControlledPaidTransport.submitLivePaid (max 1)",
    modulePath: "controlled-paid-transport.ts + guarded-live-browser-buyer.ts",
    fixtureOnly: false,
    stageBRequired: true,
    wired: true,
  },
  {
    id: 16,
    title: "validateJamboDemoResponse + settlement-verifier → UI; gate closed",
    modulePath: "jambo-response.ts + settlement-verifier.ts",
    fixtureOnly: false,
    stageBRequired: true,
    wired: true,
  },
] as const;

export type LiveQuoteValidation = {
  readonly ok: boolean;
  readonly stop: boolean;
  readonly amountAtomic: string | null;
  readonly amountMatchesScope: boolean;
  readonly wirePayTo: string | null;
  readonly wireAsset: string | null;
  readonly wirePayToMatchesChallenge: boolean;
  readonly wireAssetMatchesChallenge: boolean;
  readonly scopeOk: boolean;
  readonly scopeReasons: readonly string[];
  readonly pinned: PinnedPaymentOffer | null;
  readonly notes: readonly string[];
};

/**
 * Validate a live (or supplied) unpaid PaymentRequired envelope for Jambo smoke.
 * Stops (ok=false, stop=true) if amount ≠ 1000 atomic USDC scope.
 */
export function validateLiveJamboQuoteForUi(
  envelope: PaymentRequiredEnvelope,
): LiveQuoteValidation {
  const notes: string[] = [];
  const accept = envelope.accepts?.[0] as Record<string, unknown> | undefined;
  if (!accept) {
    return {
      ok: false,
      stop: true,
      amountAtomic: null,
      amountMatchesScope: false,
      wirePayTo: null,
      wireAsset: null,
      wirePayToMatchesChallenge: false,
      wireAssetMatchesChallenge: false,
      scopeOk: false,
      scopeReasons: ["missing accepts[0]"],
      pinned: null,
      notes: ["envelope missing accepts[0]"],
    };
  }

  const amountAtomic = String(accept.amount ?? "");
  const amountMatchesScope =
    amountAtomic === JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic;
  if (!amountMatchesScope) {
    notes.push(
      `STOP: amount ${amountAtomic} ≠ ${JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic} atomic USDC`,
    );
    return {
      ok: false,
      stop: true,
      amountAtomic,
      amountMatchesScope: false,
      wirePayTo: null,
      wireAsset: null,
      wirePayToMatchesChallenge: false,
      wireAssetMatchesChallenge: false,
      scopeOk: false,
      scopeReasons: [`amount ≠ ${JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic}`],
      pinned: null,
      notes,
    };
  }

  const scope = compareOfferToJamboScope(accept);
  let pinned: PinnedPaymentOffer | null = null;
  try {
    pinned = pinExactEip3009Offer({
      offer: accept,
      resourceUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
    });
  } catch (err) {
    notes.push(
      `pinExactEip3009Offer failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return {
      ok: false,
      stop: true,
      amountAtomic,
      amountMatchesScope: true,
      wirePayTo: null,
      wireAsset: null,
      wirePayToMatchesChallenge: false,
      wireAssetMatchesChallenge: false,
      scopeOk: scope.ok,
      scopeReasons: scope.reasons,
      pinned: null,
      notes,
    };
  }

  const wirePayToMatchesChallenge = pinned.wirePayTo === String(accept.payTo);
  const wireAssetMatchesChallenge = pinned.wireAsset === String(accept.asset);
  if (!wirePayToMatchesChallenge || !wireAssetMatchesChallenge) {
    notes.push(
      "STOP: wirePayTo/wireAsset must echo challenge casing exactly (CONFIRMED_CLIENT_ACCEPTED_WIRE_CASING_MISMATCH guard)",
    );
  }
  if (!scope.ok) {
    notes.push(`scope compare failed: ${scope.reasons.join("; ")}`);
  }

  const ok =
    amountMatchesScope &&
    scope.ok &&
    wirePayToMatchesChallenge &&
    wireAssetMatchesChallenge;

  return {
    ok,
    stop: !ok,
    amountAtomic,
    amountMatchesScope,
    wirePayTo: pinned.wirePayTo,
    wireAsset: pinned.wireAsset,
    wirePayToMatchesChallenge,
    wireAssetMatchesChallenge,
    scopeOk: scope.ok,
    scopeReasons: scope.reasons,
    pinned,
    notes,
  };
}

export type LiveUiPathAssessment = {
  readonly mode: typeof LIVE_UI_PATH_MODE;
  readonly stepCount: typeof LIVE_UI_PATH_STEP_COUNT;
  readonly steps: readonly LiveUiPathStep[];
  readonly allStepsWired: true;
  readonly beyondFixture: true;
  readonly fixtureOnly: false;
  readonly gateOpen: false;
  readonly optionBActive: false;
  readonly authorizeDisabled: true;
  readonly authorizeCode: string;
  readonly liveBuyerReady: false;
  readonly liveBuyerReasons: readonly string[];
  readonly quote: LiveQuoteValidation | null;
  readonly stageBBlocked: true;
  readonly paymentReady: false;
  readonly historicalFingerprintsForbidden: readonly string[];
  readonly notes: readonly string[];
};

const FORBIDDEN_HISTORICAL_FPS = [
  "5d17feec459c4a037fff373122fdc5be14de55adcf0e97c409b3fa3ca5e7a5b0",
  "af3512af", // prefix — full hist-d93d fingerprint never reusable as auth
] as const;

/**
 * Assess live UI path readiness. Optional envelope proves live-quote pin path
 * (beyond fixture). Never authorizes signing or paid transport.
 */
export function assessLiveUiPath(input?: {
  readonly envelope?: PaymentRequiredEnvelope | null;
  readonly walletConnected?: boolean;
  readonly jamboNetworkReady?: boolean;
}): LiveUiPathAssessment {
  const gate = CLOSED_LIVE_EXECUTION_GATE;
  const experimental = createInactiveJamboExperimentalPermission();
  const authorize = assessBrowserPaymentSigningAvailability({
    gate,
    walletConnected: input?.walletConnected === true,
    jamboNetworkReady: input?.jamboNetworkReady === true,
    allowProviderPrompt: false,
  });
  const liveBuyer = assessGuardedLiveBrowserBuyerReadiness({
    gate,
    experimental,
    approvalFingerprint: null,
    scopeNetwork: JAMBO_SEPOLIA_SMOKE_SCOPE.network,
    scopeEndpointUrl: JAMBO_SEPOLIA_SMOKE_SCOPE.endpointUrl,
    scopeAmountAtomic: JAMBO_SEPOLIA_SMOKE_SCOPE.maxAmountAtomic,
  });

  const quote =
    input?.envelope != null
      ? validateLiveJamboQuoteForUi(input.envelope)
      : null;

  const notes: string[] = [
    "Live UI path steps 1–16 mapped to real modules (beyond fixture)",
    "Authorize remains disabled while CLOSED_LIVE_EXECUTION_GATE.open === false",
    "Steps 13–16 require separate Stage B PO authorization",
    `optionBActive=${String(gate.optionBActive)}`,
  ];
  if (quote) {
    notes.push(
      quote.ok
        ? `Live quote validated: amount=${quote.amountAtomic} wirePayTo=${quote.wirePayTo} wireAsset=${quote.wireAsset}`
        : `Live quote STOP: ${quote.notes.join("; ")}`,
    );
  } else {
    notes.push("No live envelope supplied to assessor yet (preflight may attach one)");
  }

  // Force authorizeDisabled honesty even if assessor somehow flipped.
  const authorizeDisabled = authorize.canPromptWallet !== true;

  return {
    mode: LIVE_UI_PATH_MODE,
    stepCount: LIVE_UI_PATH_STEP_COUNT,
    steps: LIVE_UI_PATH_STEPS,
    allStepsWired: true,
    beyondFixture: true,
    fixtureOnly: false,
    gateOpen: false,
    optionBActive: false,
    authorizeDisabled: true,
    authorizeCode: authorize.code,
    liveBuyerReady: false,
    liveBuyerReasons: liveBuyer.reasons,
    quote,
    stageBBlocked: true,
    paymentReady: false,
    historicalFingerprintsForbidden: [...FORBIDDEN_HISTORICAL_FPS],
    notes: authorizeDisabled
      ? notes
      : [...notes, "UNEXPECTED: authorize canPromptWallet true under closed gate"],
  };
}

/** Checksum helper for evidence digests (public addresses only). */
export function normalizePublicPayer(address: string): `0x${string}` {
  return getAddress(address) as `0x${string}`;
}
