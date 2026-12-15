/**
 * D18.4-B — Direct hiring resolution (server-safe).
 *
 * Form/parse helpers live in direct-hire-form.ts for the browser bundle.
 *
 * NO_REAL_LLM / NO_LIVE_PAYMENT / NO_SIGNING
 */

import {
  getIndependentX402ServiceByIdentityKey,
  isIndependentX402IdentityKey,
  QUICKNODE_INDEPENDENT_SERVICE_ID,
} from "../marketplace/independent-x402-catalog.ts";
import {
  resolveHireContext,
  type HireContextResolution,
} from "./hire-context.ts";

export {
  buildQuickNodeDirectDemoIntent,
  directHireFormSpecFor,
  parseDirectHireInputs,
  type DirectHireField,
  type DirectHireFormSpec,
  type DirectHireInputParseResult,
} from "./direct-hire-form.ts";

export function resolveDirectHireContext(args: {
  readonly agentIdentityKey?: string | null;
  readonly serviceId?: string | null;
  readonly repoRoot?: string;
}): HireContextResolution {
  const identityKey = (args.agentIdentityKey ?? "").trim();
  const serviceId = (args.serviceId ?? "").trim();

  if (isIndependentX402IdentityKey(identityKey)) {
    const entry = getIndependentX402ServiceByIdentityKey(identityKey);
    if (!entry) {
      return { ok: false, reason: "unknown_independent_service" };
    }
    if (
      serviceId !== entry.serviceId &&
      serviceId !== QUICKNODE_INDEPENDENT_SERVICE_ID &&
      serviceId !== "quicknode-0g-galileo-latest-block"
    ) {
      return { ok: false, reason: "service_not_hire_prep" };
    }
    return {
      ok: true,
      identityKey: entry.identityKey,
      providerKey: entry.providerKey,
      displayName: entry.displayName,
      registrationNetwork: entry.registrationNetwork,
      networkLabel: entry.networkLabel,
      serviceId: entry.serviceId,
      serviceName: "Latest block number",
      serviceDescription: entry.advertisedDescription,
      adapterId: "independent-x402:quicknode-eth-block-number@1",
      hireServiceKind: "quicknode-block-number",
      seedText:
        "Get the latest block number via QuickNode eth_blockNumber (Base Sepolia x402).",
      requiredInputs: [],
      structuredInputs: {},
    };
  }

  return resolveHireContext(args);
}
