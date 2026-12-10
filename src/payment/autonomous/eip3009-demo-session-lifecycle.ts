/**
 * D15.3-D4D-G2-B — Demo session lifecycle (server/Node bindings).
 * Browser UI must import from eip3009-demo-session-lifecycle-core.ts only.
 */

import {
  DEMO_SESSION_ACTIVATION_TTL_SEC,
  buildDemoSessionPolicyBinding,
  deriveDemoSessionLifecycle,
  verifyDemoSessionPublicAddress,
  type DemoSessionLifecycleView,
  type DemoSessionPolicyBinding,
} from "./eip3009-demo-session-lifecycle-core.ts";
import {
  G1_APPROVED_RECIPIENT,
  G1_SERVICE_ENDPOINT,
} from "./eip3009-demo-session-constants.ts";
import {
  readEip3009SessionProduct,
  writeEip3009SessionProduct,
  type Eip3009SessionProductRecord,
} from "./eip3009-session-product-store.ts";

export * from "./eip3009-demo-session-lifecycle-core.ts";

export function bindVerifiedDemoSessionAddress(input: {
  readonly address: string;
  readonly dir?: string;
}):
  | {
      readonly ok: true;
      readonly record: Eip3009SessionProductRecord;
      readonly lifecycle: DemoSessionLifecycleView;
      readonly policy: DemoSessionPolicyBinding;
    }
  | { readonly ok: false; readonly reason: string } {
  const v = verifyDemoSessionPublicAddress({ address: input.address });
  if (!v.ok) return v;

  const record = writeEip3009SessionProduct(
    {
      sessionId: `demo_${Math.floor(Date.now() / 1000).toString(16)}`,
      status: "created",
      sessionAddress: v.address,
      approvedFundingExposureAtomic: "1000",
      perHireMaximumAtomic: "1000",
      allowedRecipient: G1_APPROVED_RECIPIENT,
      allowedServiceEndpoint: G1_SERVICE_ENDPOINT,
      remainingSessionBalanceLabel:
        "Not funded — awaiting separate funding Gate / USDC receipt",
      expiresAtUnix: null,
      activatedAtUnix: null,
      fundingStatus: "not_funded",
      oneShotExecutionStatus: "created",
      settlementResult: null,
      signerRuntimeStatus: "not_armed",
      demoCustodyNote:
        "Demo local-key custody: same OS user processes (including Cursor) could read the key file — accepted PO risk for this demo only",
    },
    input.dir,
  );
  const lifecycle = deriveDemoSessionLifecycle(record);
  return {
    ok: true,
    record,
    lifecycle,
    policy: buildDemoSessionPolicyBinding(v.address),
  };
}

export function markDemoSessionFundedConfirmed(
  dir?: string,
): Eip3009SessionProductRecord {
  return writeEip3009SessionProduct(
    {
      fundingStatus: "funded_confirmed",
      remainingSessionBalanceLabel:
        "Funded confirmed (operational attestation) — max 1000 atomic",
    },
    dir,
  );
}

export function activateDemoSessionArming(
  dir?: string,
): Eip3009SessionProductRecord {
  const now = Math.floor(Date.now() / 1000);
  return writeEip3009SessionProduct(
    {
      signerRuntimeStatus: "armed",
      activatedAtUnix: now,
      expiresAtUnix: now + DEMO_SESSION_ACTIVATION_TTL_SEC,
      status: "created",
      oneShotExecutionStatus: "created",
    },
    dir,
  );
}

export function readDemoSessionLifecycle(
  dir?: string,
  nowUnix = Math.floor(Date.now() / 1000),
): DemoSessionLifecycleView {
  return deriveDemoSessionLifecycle(
    readEip3009SessionProduct(dir),
    nowUnix,
  );
}
