/**
 * User-facing payment availability for hire-ready services (browser-safe).
 *
 * Mirrors what the product can actually execute today. It never opens a
 * payment gate and never replaces server-side authorization — it only decides
 * what the interface is allowed to promise before a user starts a payment.
 */

export type ServicePaymentAvailability = {
  readonly state: "available" | "unavailable";
  /** Short status for cards and service rows. */
  readonly label: string;
  /** Plain-language limitation, or null when payment is supported. */
  readonly limitation: string | null;
  readonly manualPayment: boolean;
  readonly autonomousPayment: boolean;
};

const UNAVAILABLE_FOR_PAYMENT: ServicePaymentAvailability = {
  state: "unavailable",
  label: "Currently unavailable for payment",
  limitation: "This service is currently unavailable for payment.",
  manualPayment: false,
  autonomousPayment: false,
};

const AGENT402_MAINNET: ServicePaymentAvailability = {
  state: "available",
  label: "Pay with your wallet on Base Mainnet",
  limitation: null,
  manualPayment: true,
  autonomousPayment: false,
};

/**
 * Existing QuickNode x402 endpoint on Base Sepolia.
 * Manual wallet approval and an autonomous session are both available.
 * Mainnet autonomous payment stays off.
 */
const QUICKNODE_SEPOLIA: ServicePaymentAvailability = {
  state: "available",
  label: "Pay with your wallet or a payment session on Base Sepolia",
  limitation: null,
  manualPayment: true,
  autonomousPayment: true,
};

/**
 * Registered agents whose hiring flow can currently reach a payment step.
 * Everything else that is integrated for task preparation reports the
 * limitation instead of implying a payment can be attempted.
 */
const PAYABLE_AGENT_IDS_BY_NETWORK: Readonly<Record<string, ReadonlySet<string>>> =
  {
    "eip155:8453": new Set(["94639"]),
  };

function parseIdentityKey(
  identityKey: string,
): { readonly network: string; readonly agentId: string } | null {
  const parts = identityKey.split("/");
  if (parts.length !== 3) return null;
  return { network: parts[0]!, agentId: parts[2]! };
}

export function paymentAvailabilityForIdentity(
  identityKey: string,
): ServicePaymentAvailability {
  if (
    identityKey === "independent-x402/quicknode/0g-galileo" ||
    identityKey.startsWith("independent-x402/quicknode/")
  ) {
    return QUICKNODE_SEPOLIA;
  }
  const parsed = parseIdentityKey(identityKey);
  if (parsed == null) return UNAVAILABLE_FOR_PAYMENT;
  if (PAYABLE_AGENT_IDS_BY_NETWORK[parsed.network]?.has(parsed.agentId)) {
    return AGENT402_MAINNET;
  }
  return UNAVAILABLE_FOR_PAYMENT;
}

/** Pre-payment notice for a prepared hire, keyed by the hire path kind. */
export function paymentAvailabilityForPathKind(
  pathKind: string,
): ServicePaymentAvailability {
  if (pathKind === "agent402-draft") return AGENT402_MAINNET;
  if (
    pathKind === "quicknode-block-number" ||
    pathKind === "independent-x402-quicknode"
  ) {
    return QUICKNODE_SEPOLIA;
  }
  return UNAVAILABLE_FOR_PAYMENT;
}

/** Hire-service-kind → payment capability (direct hire). */
export function paymentAvailabilityForHireServiceKind(
  hireServiceKind: string,
): ServicePaymentAvailability {
  if (hireServiceKind === "json-validation") return AGENT402_MAINNET;
  if (hireServiceKind === "quicknode-block-number") return QUICKNODE_SEPOLIA;
  return UNAVAILABLE_FOR_PAYMENT;
}

export const HIRING_UNAVAILABLE_LABEL = "Hiring unavailable";
export const HIRING_UNAVAILABLE_DESCRIPTION =
  "This agent cannot currently be hired through AgentHire. It is listed for discovery only.";
