/**
 * D15.3-B1 — Offline ERC-7710 lab public surface.
 * Isolated experimental Option B path. Product autonomous gate stays CLOSED.
 */

export {
  LAB_AGGREGATE_CEILING_ATOMIC,
  LAB_DELEGATE_PRIVATE_KEY,
  LAB_DEFAULT_ANVIL_PORT,
  LAB_FACILITATOR_PRIVATE_KEY,
  LAB_FRAMEWORK_VERSION,
  LAB_HIRE1_AMOUNT_ATOMIC,
  LAB_HIRE2_AMOUNT_ATOMIC,
  LAB_HIRE3_AMOUNT_ATOMIC,
  LAB_LEAF_EXPIRY_SECONDS,
  LAB_MODE,
  LAB_NETWORK,
  LAB_OWNER_PRIVATE_KEY,
  LAB_PARENT_TTL_SECONDS,
  LAB_PAY_TO,
  LAB_PER_PAYMENT_CEILING_ATOMIC,
  LAB_PERIOD_DURATION_SECONDS,
  LAB_SELLER_LABEL,
  OPTION_B_ERC7710_LAB_GATE,
} from "./constants.ts";

export {
  assertOptionBLabConfig,
  buildOptionBLabPaymentPayload,
  rejectIfMissingErc7710,
  type OptionBLabBuyerConfig,
} from "./buyer-adapter.ts";

export {
  bootstrapErc7710LabEnvironment,
  readTokenBalance,
  startLabAnvil,
  stopLabAnvil,
} from "./local-environment.ts";

export {
  settleLabPayment,
  verifyLabPayment,
} from "./local-facilitator.ts";

export {
  createPeriodicParentPermission,
  revokeParentPermission,
} from "./parent-permission.ts";

export {
  readPeriodicParentAllowance,
  verifyOwnerSignatureShape,
  type PeriodAllowanceRead,
} from "./period-state-reader.ts";

export {
  OWNER_REVOCATION_MODE,
  revokeDelegationAsOwner,
  revokeLeafPermissionAsDelegate,
  revokeLeafPermissionAsOwner,
  revokeParentPermissionAsOwner,
} from "./owner-revocation.ts";

export {
  asErrorMessage,
  buildLeafUnderParent,
  directRedeemTransfer,
} from "./direct-redeem.ts";

export { describePeriodicParentSemantics } from "./policy-semantics.ts";

export {
  assessLabPayloadCompatibility,
  probeMetaMaskFacilitatorHosts,
  type FacilitatorHostProbe,
} from "./facilitator-preflight.ts";

export { buildBaseSepoliaReadinessPackage } from "./sepolia-readiness.ts";

export {
  attemptLabHire,
  describeLabFixtureBoundary,
} from "./orchestrator.ts";

export {
  buildLabPaymentRequirements,
  startLabSellerFixture,
  type LabSellerFixture,
} from "./seller-fixture.ts";

export type {
  EnforcementLayer,
  LabEnvironmentHandles,
  LabHireResult,
  LabPaymentPayload,
  LabPaymentRequirements,
  LabSettleResult,
  ParentPermissionRecord,
} from "./types.ts";
