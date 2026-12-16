/**
 * D13.5-A — Final integration / Mainnet execution readiness.
 * OFFLINE_FIXTURE / ISOLATED_TEST_SIGNING / LIVE_SETTLEMENT_INJECTED_RPC /
 * NO_MAINNET_PAYMENT / GATE_CLOSED
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createInjectedSettlementReceiptClient,
  HIRE_SCOPED_HANDLER_CHAIN_IDS,
  resolveExperimentScopeForHirePath,
  runHireScopedOfflineHandlerChain,
  prepareHireScopedOfflineSigning,
  completeHireScopedOfflineSigning,
  HireScopedHandlerChainError,
  verifySettlementLiveReadonly,
  ExperimentDurableLimitError,
  reserveUnsignedChallenge,
  reserveSigningRequest,
  createAgent402MainnetExperimentScope,
} from "../src/payment/execution-prep/index.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { getAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { normalizeEip712TypedDataForVerify } from "../src/payment/execution-prep/eip712-signature-verify.ts";

const agent402Fixture = JSON.parse(
  readFileSync(
    join(process.cwd(), "tests/fixtures/d134/agent402-multi-accept.json"),
    "utf8",
  ),
) as { envelope: import("../src/payment/x402-buyer/types.ts").PaymentRequiredEnvelope };

const taskConsoleSrc = readFileSync(
  join(process.cwd(), "components/TaskConsole.tsx"),
  "utf8",
);
const paymentPanelSrc = readFileSync(
  join(process.cwd(), "components/BrowserWalletPaymentPanel.tsx"),
  "utf8",
);
const actionsSrc = readFileSync(
  join(process.cwd(), "src/ui/browser-x402-actions.ts"),
  "utf8",
);

describe("D13.5-A Task A — ExperimentScope in actual handlers", () => {
  it("maps agent402-draft to Mainnet scope without silent Jambo", () => {
    const resolved = resolveExperimentScopeForHirePath("agent402-draft");
    expect(resolved.label).toBe("agent402");
    expect(resolved.scope.chainId).toBe(8453);
    expect(resolved.scope.endpointUrl).toBe(
      "https://agent402.tools/api/json-validate",
    );
    expect(resolved.scope.method).toBe("POST");
    expect(resolved.authorizeExecutable).toBe(false);
    expect(resolved.mainnetPaymentExecutable).toBe(false);
  });

  it("refuses unsupported pathKinds (no silent Jambo)", () => {
    expect(() =>
      resolveExperimentScopeForHirePath("incomplete"),
    ).toThrow(HireScopedHandlerChainError);
  });

  it("TaskConsole mounts payment panel for agent402-draft", () => {
    expect(taskConsoleSrc).toContain('pathKind === "agent402-draft"');
    expect(taskConsoleSrc).toContain("BrowserWalletPaymentPanel");
  });

  it("server actions expose scoped Hire prep/complete", () => {
    expect(actionsSrc).toContain("actionPrepareHireScopedOfflineSigning");
    expect(actionsSrc).toContain("actionCompleteHireScopedOfflineSigning");
    expect(actionsSrc).toContain("prepareHireScopedOfflineSigning");
    expect(actionsSrc).toContain("completeHireScopedOfflineSigning");
  });

  it("payment panel skips Jambo live-quote auto-load for Mainnet scopes", () => {
    expect(paymentPanelSrc).toContain("isScopedMainnetHire");
    expect(paymentPanelSrc).toContain("isAgent402MainnetLive");
    expect(paymentPanelSrc).toContain("NOT_EXECUTABLE");
    expect(paymentPanelSrc).toContain("browser-wallet-scoped-offline-prep");
    expect(paymentPanelSrc).toContain("silent Jambo fallback");
  });
});

describe("D13.5-A Task C/D — live settlement + durable limits", () => {
  it("full hire-scoped handler chain uses live-readonly settlement", async () => {
    const result = await runHireScopedOfflineHandlerChain({
      pathKind: "agent402-draft",
      envelope: agent402Fixture.envelope,
      serviceBody: { valid: true, errors: [] },
    });
    expect(result.ok).toBe(true);
    expect(result.settlementSource).toBe("live-readonly");
    expect(result.settlement.source).toBe("live-readonly");
    expect(result.settlement.verified).toBe(true);
    expect(result.experimentScopeUsed).toBe(true);
    expect(result.silentJamboFallback).toBe(false);
    expect(result.authorizeExecutable).toBe(false);
    expect(result.durableLimits.unsignedChallenges).toBe(1);
    expect(result.durableLimits.signingRequests).toBe(1);
    expect(result.durableLimits.paidRequests).toBe(1);
    expect(result.handlers).toEqual([...HIRE_SCOPED_HANDLER_CHAIN_IDS]);
    expect(result.scope.chainId).toBe(8453);
  }, 30_000);

  it("durable limits refuse double unsigned at real boundary", () => {
    const evidenceDir = mkdtempSync(join(tmpdir(), "d135a-limits-"));
    const scope = createAgent402MainnetExperimentScope();
    reserveUnsignedChallenge({ evidenceDir, scope });
    expect(() =>
      reserveUnsignedChallenge({ evidenceDir, scope }),
    ).toThrow(ExperimentDurableLimitError);
  });

  it("durable limits refuse double signing at real boundary", () => {
    const evidenceDir = mkdtempSync(join(tmpdir(), "d135a-sign-"));
    const scope = createAgent402MainnetExperimentScope();
    reserveSigningRequest({ evidenceDir, scope });
    expect(() =>
      reserveSigningRequest({ evidenceDir, scope }),
    ).toThrow(ExperimentDurableLimitError);
  });

  it("live settlement verifier classifications via injected RPC", async () => {
    const scope = createAgent402MainnetExperimentScope();
    const payer = getAddress(
      "0x1111111111111111111111111111111111111111",
    ) as `0x${string}`;
    const txHash =
      "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" as const;

    const okClient = createInjectedSettlementReceiptClient({
      chainId: 8453,
      asset: getAddress(scope.asset) as `0x${string}`,
      from: payer,
      to: getAddress(scope.payTo) as `0x${string}`,
      amountAtomic: scope.maxAmountAtomic,
      txHash,
    });
    const ok = await verifySettlementLiveReadonly({
      client: okClient,
      txHash,
      expected: {
        network: "eip155:8453",
        asset: getAddress(scope.asset) as `0x${string}`,
        payTo: getAddress(scope.payTo) as `0x${string}`,
        amountAtomic: "1000",
        payer,
        attemptId: "d135a-settlement",
      },
    });
    expect(ok.verified).toBe(true);
    expect(ok.source).toBe("live-readonly");

    const missing = createInjectedSettlementReceiptClient({
      chainId: 8453,
      asset: getAddress(scope.asset) as `0x${string}`,
      from: payer,
      to: getAddress(scope.payTo) as `0x${string}`,
      amountAtomic: scope.maxAmountAtomic,
      txHash,
      omitTransfer: true,
    });
    const miss = await verifySettlementLiveReadonly({
      client: missing,
      txHash,
      expected: {
        network: "eip155:8453",
        asset: getAddress(scope.asset) as `0x${string}`,
        payTo: getAddress(scope.payTo) as `0x${string}`,
        amountAtomic: "1000",
        payer,
        attemptId: "d135a-settlement-miss",
      },
    });
    expect(miss.verified).toBe(false);
    expect(miss.source).toBe("live-readonly");
  });

  it("prep/complete split binds ExperimentScope end-to-end", async () => {
    const privateKey = generatePrivateKey();
    const account = privateKeyToAccount(privateKey);
    const evidenceDir = mkdtempSync(join(tmpdir(), "d135a-split-"));
    const prepared = await prepareHireScopedOfflineSigning({
      pathKind: "agent402-draft",
      envelope: agent402Fixture.envelope,
      payer: account.address,
      evidenceDir,
    });
    expect(prepared.scope.chainId).toBe(8453);
    expect(prepared.authorizeExecutable).toBe(false);

    const signature = await account.signTypedData(
      normalizeEip712TypedDataForVerify(prepared.typedData),
    );
    const completed = await completeHireScopedOfflineSigning({
      pathKind: "agent402-draft",
      scope: prepared.scope,
      evidenceDir: prepared.evidenceDir,
      sessionId: prepared.sessionId,
      attemptId: prepared.attemptId,
      signature,
      payer: account.address,
      store: prepared.store,
      durableAuth: prepared.durableAuth,
      ledger: prepared.ledger,
      serviceBody: { valid: true, errors: [] },
    });
    expect(completed.ok).toBe(true);
    expect(completed.settlementSource).toBe("live-readonly");
    expect(completed.settlement.verified).toBe(true);
    expect(completed.durableLimits.paidRequests).toBe(1);
  }, 30_000);
});

describe("D13.5-A Task E — PGA remains non-executable; Agent402 live gated separately", () => {
  it("PGA Authorize stays NOT_EXECUTABLE; Agent402 unpaid quote decoupled from paid exec", () => {
    expect(paymentPanelSrc).toContain("!isPgaScopedOffline");
    expect(paymentPanelSrc).toContain(
      "Authorize payment (NOT_EXECUTABLE — PGA not authorized)",
    );
    expect(paymentPanelSrc).toContain("d141-self-service-unpaid-quote");
    expect(paymentPanelSrc).toContain(
      "data-mainnet-authorize-executable={String(liveManualArmed)}",
    );
  });
});
