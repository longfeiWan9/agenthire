/**
 * D18.5-B B1-A — Manual execution handler behavioral evidence.
 * Isolated doubles only. Gates closed. Zero live payment / LLM / signing.
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { ApplicationHireView } from "../src/hiring/application-hire-types.ts";
import {
  acquireSelfServiceUnpaidQuote,
  getSelfServiceUnpaidQuoteEnvelope,
  resetSelfServiceUnpaidQuotesForTests,
} from "../src/payment/execution-prep/self-service-unpaid-quote.ts";
import { resolveManualPaymentPolicy } from "../src/payment/execution-prep/manual-payment-policy.ts";
import {
  createPerHireManualAuthorization,
  resetPerHireManualAuthForTests,
} from "../src/payment/execution-prep/per-hire-manual-authorization.ts";
import { resetHireScopedDurableLimitsForTests } from "../src/payment/execution-prep/hire-scoped-durable-limits.ts";
import {
  createControlledWalletDouble,
  runControlledSelfServiceOrchestration,
} from "../src/payment/execution-prep/self-service-paid-orchestration.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import type { PaymentRequiredEnvelope } from "../src/payment/x402-buyer/types.ts";
import {
  createEmptyExecuteHireCounters,
  decideExecuteHireRoute,
  dispatchExecuteHireWithHandlers,
} from "../src/ui/execute-hire-routing.ts";
import { paymentAvailabilityForIdentity } from "../src/ui/service-payment-availability.ts";

const fixture = JSON.parse(
  readFileSync(
    join(process.cwd(), "tests/fixtures/d134/agent402-multi-accept.json"),
    "utf8",
  ),
) as { envelope: PaymentRequiredEnvelope };

const AGENT402_KEY =
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639";
const QUICKNODE_KEY = "independent-x402/quicknode/0g-galileo";

function hireView(overrides?: Partial<ApplicationHireView>): ApplicationHireView {
  return {
    schemaVersion: "d103-application-hire@1",
    mode: "APPLICATION_INTEGRATION / OFFLINE_ONLY / NO_LLM_API_CALL / NO_PROVIDER_IO / NO_RPC / NO_SIGNING / NO_PAYMENT",
    applicationHireId: overrides?.applicationHireId ?? "hire-d185b-m",
    pathKind: overrides?.pathKind ?? "agent402-draft",
    phase: overrides?.phase ?? "HIRE_DRAFTED",
    phaseReason: "test",
    userRequest: overrides?.userRequest ?? "validate json",
    detectedIntent: "json-validation",
    detectedCapabilityId: "json-validation",
    selectedProviderKey: "eip155:8453/agent402/94639",
    registrationNetwork: "eip155:8453",
    coordinator: null,
    llmCoordinator: null,
    draftHire: null,
    historicalAttempt: null,
    jamboFreshPrep: null,
    operatorHandoff: null,
    evidence: {
      kind: "none",
      label: "none",
      historical: false,
      createsPaymentAuthorization: false,
      attemptRecordId: null,
      classification: null,
      settlementTxHash: null,
      notes: [],
    },
    readiness: {
      paymentReady: false,
      liveGateOpen: false,
      optionBActive: false,
      activeApprovalCreated: false,
      freshQuoteAvailable: false,
      freshQuoteRequired: true,
      humanApprovalDisplayReady: false,
      operatorHandoffReady: false,
      mainnetPaymentExecutable: false,
      blockers: [],
    },
    safety: {
      liveGateOpen: false,
      optionBActive: false,
      paymentReady: false,
      signingPerformed: false,
      providerIoPerformed: false,
      openAiApiCalled: false,
      activeApprovalCreated: false,
    },
    notes: [],
    ...overrides,
  } as ApplicationHireView;
}

describe("D18.5-B A-M routing + instrumented handlers", () => {
  it("A-M03/M04: eligible Agent402 manual invokes manual once; autonomous never", async () => {
    const counters = createEmptyExecuteHireCounters();
    const cap = paymentAvailabilityForIdentity(AGENT402_KEY);
    expect(cap.manualPayment).toBe(true);
    expect(cap.autonomousPayment).toBe(false);

    const out = await dispatchExecuteHireWithHandlers({
      paymentMode: "manual",
      capability: cap,
      counters,
      manualHandler: async () => ({ paidDispatch: false, ok: true, detail: "manual" }),
      autonomousHandler: async () => ({
        paidDispatch: true,
        ok: true,
        detail: "autonomous-should-not-run",
      }),
    });
    expect(out.decision.action).toBe("invoke_manual");
    expect(counters.manualInvocations).toBe(1);
    expect(counters.autonomousInvocations).toBe(0);
    expect(counters.paidDispatchAttempts).toBe(0);
  });

  it("A-M05/M04: QuickNode manual selection invokes the manual handler once", async () => {
    const counters = createEmptyExecuteHireCounters();
    const cap = paymentAvailabilityForIdentity(QUICKNODE_KEY);
    expect(cap.manualPayment).toBe(true);
    expect(cap.autonomousPayment).toBe(true);

    const out = await dispatchExecuteHireWithHandlers({
      paymentMode: "manual",
      capability: cap,
      counters,
      manualHandler: async () => ({ paidDispatch: false, ok: true, detail: "manual" }),
      autonomousHandler: async () => ({ paidDispatch: true, ok: true }),
    });
    expect(out.decision.action).toBe("invoke_manual");
    expect(counters.manualInvocations).toBe(1);
    expect(counters.autonomousInvocations).toBe(0);
    expect(counters.paidDispatchAttempts).toBe(0);
    expect(counters.blockedCount).toBe(0);
  });

  it("A-M04 safety: manual mode never selects invoke_autonomous", () => {
    for (const key of [AGENT402_KEY, QUICKNODE_KEY]) {
      const d = decideExecuteHireRoute({
        paymentMode: "manual",
        capability: paymentAvailabilityForIdentity(key),
      });
      expect(d.action).not.toBe("invoke_autonomous");
    }
  });
});

describe("D18.5-B A-M06/M08/M09 controlled orchestration boundary", () => {
  let evidenceDir: string;

  beforeEach(() => {
    resetSelfServiceUnpaidQuotesForTests();
    resetPerHireManualAuthForTests();
    evidenceDir = mkdtempSync(join(tmpdir(), "d185b-orch-"));
    resetHireScopedDurableLimitsForTests(evidenceDir);
  });

  async function prepareEligible(hireId: string) {
    const signer = createControlledWalletDouble();
    const policy = resolveManualPaymentPolicy({
      AGENTHIRE_MANUAL_PAYMENT_POLICY: "isolated-test",
    });
    const quote = await acquireSelfServiceUnpaidQuote({
      hireView: hireView({ applicationHireId: hireId }),
      payer: signer.address,
      chainId: 8453,
      walletConnected: true,
      boundNetworkReady: true,
      envelope: fixture.envelope,
      evidenceDir,
      forceRefresh: true,
    });
    expect(quote.ok).toBe(true);
    if (!quote.ok) throw new Error("quote failed");
    const authorization = createPerHireManualAuthorization({
      hireId,
      quoteFingerprint: quote.context.quoteFingerprint,
      approvalFingerprint: quote.context.approvalFingerprint,
      payer: signer.address,
      chainId: 8453,
      amountAtomic: quote.context.amountAtomic,
      asset: quote.context.wireAsset,
      recipient: quote.context.wirePayTo,
      resourceUrl: quote.context.resourceUrl,
      provenance: quote.context.provenance,
      policy,
      explicitUserApproval: true,
      confirmedExactTerms: true,
    });
    return {
      signer,
      policy,
      quote,
      authorization,
      envelope: getSelfServiceUnpaidQuoteEnvelope(hireId)!,
    };
  }

  it("A-M03: eligible manual controlled orchestration invokes production path once; livePayment false", async () => {
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    const counters = createEmptyExecuteHireCounters();
    const prepared = await prepareEligible("hire-d185b-once");

    const out = await dispatchExecuteHireWithHandlers({
      paymentMode: "manual",
      capability: { manualPayment: true, autonomousPayment: false },
      counters,
      manualHandler: async () => {
        const result = await runControlledSelfServiceOrchestration({
          hireId: "hire-d185b-once",
          payer: prepared.signer.address,
          context: prepared.quote.context,
          envelope: prepared.envelope,
          policy: prepared.policy,
          authorization: prepared.authorization,
          signer: prepared.signer,
          evidenceDir,
        });
        return {
          paidDispatch: result.livePayment === true,
          ok: result.ok,
          detail: result.kind,
        };
      },
      autonomousHandler: async () => ({ paidDispatch: true, ok: true }),
    });

    expect(out.ok).toBe(true);
    expect(out.detail).toBe("controlled-double");
    expect(counters.manualInvocations).toBe(1);
    expect(counters.autonomousInvocations).toBe(0);
    expect(counters.paidDispatchAttempts).toBe(0); // livePayment false
    rmSync(evidenceDir, { recursive: true, force: true });
  });

  it("A-M06: closed / off policy refuses orchestration (zero paid dispatch)", async () => {
    const counters = createEmptyExecuteHireCounters();
    const off = resolveManualPaymentPolicy({});
    expect(off.mode).toBe("off");
    const signer = createControlledWalletDouble();

    await expect(
      dispatchExecuteHireWithHandlers({
        paymentMode: "manual",
        capability: { manualPayment: true, autonomousPayment: false },
        counters,
        manualHandler: async () => {
          await runControlledSelfServiceOrchestration({
            hireId: "hire-closed",
            payer: signer.address,
            context: {
              provider: "Agent402",
              agentId: "94639",
              endpointUrl: off.constraints.endpointUrl,
              method: "POST",
              connectedPayerRequired: signer.address,
              network: "eip155:8453",
              chainId: 8453,
              wireAsset: off.constraints.asset,
              wirePayTo: off.constraints.recipient,
              amountAtomic: "1000",
              amountHuman: "0.001 USDC",
              resourceUrl: off.constraints.endpointUrl,
              quoteFingerprint: "x",
              approvalFingerprint: "y",
              provenance: "simulated",
              paidExecutionAuthorized: false,
              gateOpen: false,
            } as never,
            envelope: fixture.envelope,
            policy: off,
            authorization: {
              authorizationId: "none",
            } as never,
            signer,
            evidenceDir,
          });
          return { paidDispatch: true, ok: true };
        },
        autonomousHandler: async () => ({ paidDispatch: true, ok: true }),
      }),
    ).rejects.toThrow(/isolated-test|controlled orchestration requires/i);

    expect(counters.manualInvocations).toBe(1); // attempted
    expect(counters.paidDispatchAttempts).toBe(0);
    expect(counters.autonomousInvocations).toBe(0);
    rmSync(evidenceDir, { recursive: true, force: true });
  });

  it("A-M08: wallet rejection yields zero paid dispatch", async () => {
    const counters = createEmptyExecuteHireCounters();
    const prepared = await prepareEligible("hire-d185b-reject");

    const out = await dispatchExecuteHireWithHandlers({
      paymentMode: "manual",
      capability: { manualPayment: true, autonomousPayment: false },
      counters,
      manualHandler: async () => {
        try {
          await runControlledSelfServiceOrchestration({
            hireId: "hire-d185b-reject",
            payer: prepared.signer.address,
            context: prepared.quote.context,
            envelope: prepared.envelope,
            policy: prepared.policy,
            authorization: prepared.authorization,
            signTypedData: async () => {
              throw new Error("user rejected request");
            },
            evidenceDir,
          });
          return { paidDispatch: true, ok: true };
        } catch (err) {
          return {
            paidDispatch: false,
            ok: false,
            detail: err instanceof Error ? err.message : String(err),
          };
        }
      },
      autonomousHandler: async () => ({ paidDispatch: true, ok: true }),
    });

    expect(out.ok).toBe(false);
    expect(out.detail).toMatch(/reject/i);
    expect(counters.manualInvocations).toBe(1);
    expect(counters.paidDispatchAttempts).toBe(0);
    expect(counters.autonomousInvocations).toBe(0);
    rmSync(evidenceDir, { recursive: true, force: true });
  });

  it("A-M09: rapid duplicate clicks cannot create multiple paid dispatches", async () => {
    const counters = createEmptyExecuteHireCounters();
    const prepared = await prepareEligible("hire-d185b-dup");
    let inFlight = false;
    let completed = 0;

    const manualHandler = async () => {
      if (inFlight || completed > 0) {
        return { paidDispatch: false, ok: false, detail: "duplicate_blocked" };
      }
      inFlight = true;
      try {
        const result = await runControlledSelfServiceOrchestration({
          hireId: "hire-d185b-dup",
          payer: prepared.signer.address,
          context: prepared.quote.context,
          envelope: prepared.envelope,
          policy: prepared.policy,
          authorization: prepared.authorization,
          signer: prepared.signer,
          evidenceDir,
        });
        completed += 1;
        return {
          paidDispatch: result.livePayment === true,
          ok: result.ok,
          detail: result.kind,
        };
      } finally {
        inFlight = false;
      }
    };

    const [a, b, c] = await Promise.all([
      dispatchExecuteHireWithHandlers({
        paymentMode: "manual",
        capability: { manualPayment: true, autonomousPayment: false },
        counters,
        manualHandler,
        autonomousHandler: async () => ({ paidDispatch: true, ok: true }),
      }),
      dispatchExecuteHireWithHandlers({
        paymentMode: "manual",
        capability: { manualPayment: true, autonomousPayment: false },
        counters,
        manualHandler,
        autonomousHandler: async () => ({ paidDispatch: true, ok: true }),
      }),
      dispatchExecuteHireWithHandlers({
        paymentMode: "manual",
        capability: { manualPayment: true, autonomousPayment: false },
        counters,
        manualHandler,
        autonomousHandler: async () => ({ paidDispatch: true, ok: true }),
      }),
    ]);

    const oks = [a, b, c].filter((r) => r.ok);
    expect(oks.length).toBe(1);
    expect(completed).toBe(1);
    expect(counters.paidDispatchAttempts).toBe(0);
    expect(counters.autonomousInvocations).toBe(0);
    // Manual handler entered up to 3 times, but only one orchestration completed.
    expect(counters.manualInvocations).toBe(3);
    rmSync(evidenceDir, { recursive: true, force: true });
  });
});

describe("D18.5-B product wiring uses shared routing module", () => {
  it("TaskConsole and DirectHirePrepare import decideExecuteHireRoute", () => {
    const task = readFileSync(
      join(process.cwd(), "components/TaskConsole.tsx"),
      "utf8",
    );
    const direct = readFileSync(
      join(process.cwd(), "components/DirectHirePrepare.tsx"),
      "utf8",
    );
    expect(task).toMatch(/decideExecuteHireRoute/);
    expect(direct).toMatch(/decideExecuteHireRoute/);
  });
});
