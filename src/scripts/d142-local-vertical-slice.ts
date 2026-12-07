/**
 * D14.2 local vertical slice:
 * deploy → create policy → redeem 0.001 → redeem 0.002 → reject over-limit
 * + direct bypass observation + revoke check.
 *
 * LOCAL_ANVIL_ONLY / NO_PUBLIC_NETWORK / NO_LIVE_PAYMENT
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createOnChainSpendingPolicy,
  deployLocalSpendingStack,
  directOwnerTokenTransfer,
  redeemDelegatedPayment,
  revokeOnChainPolicy,
  stopLocalAnvil,
  tokenBalance,
} from "../payment/autonomous/local-chain.ts";
import { createPaymentEngine } from "../payment/autonomous/payment-engine.ts";
import { assertNoKeyMaterialInText } from "../payment/autonomous/constrained-delegate-signer.ts";

export type VerticalSliceReport = {
  readonly ok: boolean;
  readonly mode: "LOCAL_ANVIL_VERTICAL_SLICE";
  readonly steps: readonly Record<string, unknown>[];
  readonly balances: Record<string, string>;
  readonly evidencePath: string;
};

export async function runD142LocalVerticalSlice(options?: {
  readonly evidenceDir?: string;
  readonly port?: number;
}): Promise<VerticalSliceReport> {
  const evidenceDir =
    options?.evidenceDir ??
    join(process.cwd(), "docs/day14/evidence/d142-d143");
  mkdirSync(evidenceDir, { recursive: true });

  const steps: Record<string, unknown>[] = [];
  const handles = await deployLocalSpendingStack({ port: options?.port ?? 8555 });
  steps.push({
    step: "deploy",
    token: handles.token,
    manager: handles.manager,
    owner: handles.owner,
    delegate: handles.delegate,
    payTo: handles.payTo,
    rpcUrl: handles.rpcUrl,
  });

  try {
    const policy = await createOnChainSpendingPolicy(handles, {
      maxPerPaymentAtomic: 2_000n, // 0.002
      aggregateCeilingAtomic: 3_000n, // 0.003
      ttlSeconds: 3600,
    });
    steps.push({ step: "create_policy", policy });

    const engine = createPaymentEngine({ initialMode: "delegatedPolicy" });
    engine.bindLocalPolicy(policy);

    const pay1 = await engine.execute(
      {
        mode: "delegatedPolicy",
        hireId: "local-hire-001",
        amountAtomic: 1_000n,
      },
      handles,
    );
    steps.push({ step: "redeem_0_001", result: pay1 });
    if (!pay1.ok) throw new Error("first redeem failed");

    const pay2 = await engine.execute(
      {
        mode: "delegatedPolicy",
        hireId: "local-hire-002",
        amountAtomic: 2_000n,
      },
      handles,
    );
    steps.push({ step: "redeem_0_002", result: pay2 });
    if (!pay2.ok) throw new Error("second redeem failed");

    const over = await engine.execute(
      {
        mode: "delegatedPolicy",
        hireId: "local-hire-003",
        amountAtomic: 1_000n,
      },
      handles,
    );
    steps.push({ step: "reject_over_limit", result: over });
    if (over.ok || over.errorName !== "AggregateCeilingExceeded") {
      throw new Error(`expected AggregateCeilingExceeded, got ${JSON.stringify(over)}`);
    }

    // Direct owner ERC-20 transfer — out of band; policy remaining stays 0.
    const beforeDirect = await tokenBalance(handles, handles.payTo);
    await directOwnerTokenTransfer(handles, handles.payTo, 500n);
    const afterDirect = await tokenBalance(handles, handles.payTo);
    const bypassRedeem = await redeemDelegatedPayment(handles, {
      policyId: policy.policyId,
      amountAtomic: 1_000n,
    });
    steps.push({
      step: "direct_bypass_observation",
      ownerTransferMoved: (afterDirect - beforeDirect).toString(),
      autonomousRedeemStillBlocked: bypassRedeem.ok === false,
      bypassError: bypassRedeem.ok ? null : bypassRedeem.errorName,
      note: "Owner ERC-20 transfer is out-of-band and does not refill policy remainingSpend",
    });

    // Fresh policy → revoke → redeem fails
    const policy2 = await createOnChainSpendingPolicy(handles, {
      maxPerPaymentAtomic: 1_000n,
      aggregateCeilingAtomic: 1_000n,
      ttlSeconds: 3600,
    });
    await revokeOnChainPolicy(handles, policy2.policyId);
    const afterRevoke = await redeemDelegatedPayment(handles, {
      policyId: policy2.policyId,
      amountAtomic: 1_000n,
    });
    steps.push({
      step: "revoke_blocks_redeem",
      policyId: policy2.policyId,
      result: afterRevoke,
    });
    if (afterRevoke.ok) throw new Error("revoke did not block redeem");

    // Mode isolation: manual request while engine is delegated
    const isolated = await engine.execute(
      {
        mode: "manualApproval",
        hireId: "local-hire-manual-iso",
        amountAtomic: 1_000n,
      },
      handles,
    );
    steps.push({ step: "mode_isolation", result: isolated });
    if (isolated.ok || isolated.errorName !== "ModeIsolation") {
      throw new Error("mode isolation failed");
    }

    const balances = {
      owner: (await tokenBalance(handles, handles.owner)).toString(),
      payTo: (await tokenBalance(handles, handles.payTo)).toString(),
      delegateEthNote: "delegate signs only; facilitator submits redeem",
    };

    const report: VerticalSliceReport = {
      ok: true,
      mode: "LOCAL_ANVIL_VERTICAL_SLICE",
      steps,
      balances,
      evidencePath: join(evidenceDir, "vertical-slice.json"),
    };

    const json = `${JSON.stringify(report, null, 2)}\n`;
    assertNoKeyMaterialInText(json);
    writeFileSync(report.evidencePath, json, "utf8");
    writeFileSync(
      join(evidenceDir, "deploy-addresses.json"),
      `${JSON.stringify(
        {
          token: handles.token,
          manager: handles.manager,
          owner: handles.owner,
          delegate: handles.delegate,
          payTo: handles.payTo,
          rpcUrl: handles.rpcUrl,
          chainId: handles.chainId,
          label: handles.label,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    return report;
  } finally {
    await stopLocalAnvil(handles.anvil);
  }
}

const isDirect =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  (process.argv[1].endsWith("d142-local-vertical-slice.ts") ||
    process.argv[1].endsWith("d142-local-vertical-slice.js"));

if (isDirect) {
  runD142LocalVerticalSlice()
    .then((r) => {
      console.log(r.ok ? "VERTICAL_SLICE: PASS" : "VERTICAL_SLICE: FAIL");
      console.log(`evidence: ${r.evidencePath}`);
      process.exit(r.ok ? 0 : 1);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
