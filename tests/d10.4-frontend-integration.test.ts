/**
 * D10.4 — Existing frontend integration offline tests.
 * STRICTLY_OFFLINE / NO_SIGNING / NO_LIVE_PAYMENT / NO_NETWORK / NO_OPENAI.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  actionStartApplicationHire,
} from "../src/ui/application-hire-actions.ts";
import {
  sanitizeClientApplicationHirePayload,
} from "../src/ui/application-hire-boundary.ts";
import {
  DAY9_EXPLORER_SOURCE,
  listDay9ExplorerProviders,
} from "../src/ui/day9-explorer.ts";
import {
  createOfflineDemoTransport,
  runLlmCoordinator,
} from "../src/hiring/llm/index.ts";
import {
  serializeApplicationHireView,
  startApplicationHire,
} from "../src/hiring/application-hiring-service.ts";
import { prepareJamboFreshHireRequest } from "../src/hiring/jambo-hire-prep.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import { createInactiveJamboExperimentalPermission } from "../src/payment/execution-prep/experimental-permission.ts";
import {
  applicationHireToLifecycle,
} from "../src/ui/application-hire-view-adapter.ts";

const REPO = process.cwd();

describe("D10.4 Day 9 Agent Explorer (tracked catalog)", () => {
  it("lists 8 providers across both networks with unintegrated visible", () => {
    const explorer = listDay9ExplorerProviders({ repoRoot: REPO });
    expect(explorer.source).toBe(DAY9_EXPLORER_SOURCE);
    expect(explorer.counts.total).toBeGreaterThanOrEqual(50);
    expect(explorer.counts.baseMainnet).toBeGreaterThanOrEqual(25);
    expect(explorer.counts.baseSepolia).toBeGreaterThanOrEqual(25);
    expect(explorer.counts.unintegrated).toBeGreaterThan(0);
    expect(
      explorer.providers.some((p) => !p.adapterImplemented),
    ).toBe(true);
    expect(
      explorer.providers.some((p) => p.providerKey.includes("jambo")),
    ).toBe(true);
    expect(explorer.providers.every((p) => p.paymentReady === false)).toBe(
      true,
    );
    // Source path is tracked fixtures — not gitignored marketplace evidence.
    expect(explorer.source).toContain("tests/fixtures/d94a");
    expect(explorer.source).not.toContain("docs/marketplace/evidence");
  });

  it("does not require gitignored marketplace evidence for explorer", () => {
    const day9Src = readFileSync(
      join(REPO, "src/ui/day9-explorer.ts"),
      "utf8",
    );
    expect(day9Src).toMatch(/buildDay9ProviderCatalog/);
    expect(day9Src).toMatch(/tests\/fixtures\/d94a/);
    // Loader must not readFileSync marketplace evidence paths.
    expect(day9Src).not.toMatch(
      /readFileSync\([^)]*docs\/marketplace\/evidence/,
    );
    const explorerComponent = readFileSync(
      join(REPO, "components/DiscoverAgents.tsx"),
      "utf8",
    );
    expect(explorerComponent).toMatch(/DiscoverAgents|day9-agent-explorer|Refresh agents/);
    expect(explorerComponent).not.toMatch(
      /loadMarketplaceCatalog|capability-catalog\.json/,
    );
    const home = readFileSync(join(REPO, "app/page.tsx"), "utf8");
    expect(home).toMatch(/listDiscoverAgents/);
    const compat = readFileSync(
      join(REPO, "components/AgentExplorerDay9.tsx"),
      "utf8",
    );
    expect(compat).toMatch(/DiscoverAgents/);
  });
});

describe("D10.4 untrusted client boundary", () => {
  it("rejects client-injected trust/payment/coordinator objects", () => {
    const sanitized = sanitizeClientApplicationHirePayload({
      text: "Prepare Jambo protocol-demo fresh hire request",
      mode: "deterministic",
      injectedCoordinator: { routingKind: "deterministic" },
      injectedLlmResult: { routingKind: "llm" },
      paymentReady: true,
      activeApprovalCreated: true,
      liveGateOpen: true,
      optionBActive: true,
      enableLiveModel: true,
      allowLiveOpenAi: true,
      openAiApiKey: "sk-test",
      trust: { score: 99 },
      approvals: [{ id: "x" }],
    });
    expect(sanitized.rejectedClientFields).toEqual(
      expect.arrayContaining([
        "injectedCoordinator",
        "injectedLlmResult",
        "paymentReady",
        "activeApprovalCreated",
        "liveGateOpen",
        "optionBActive",
        "enableLiveModel",
        "allowLiveOpenAi",
        "openAiApiKey",
        "trust",
        "approvals",
      ]),
    );
    expect(sanitized.mode).toBe("deterministic");
  });

  it("server action discards injections and never sets openAiApiCalled", async () => {
    const result = await actionStartApplicationHire({
      text: "Prepare Jambo protocol-demo fresh hire request",
      mode: "deterministic",
      preferredNetwork: "eip155:84532",
      paymentReady: true,
      injectedLlmResult: { fake: true },
      enableLiveModel: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.openAiApiCalled).toBe(false);
    expect(result.rejectedClientFields).toEqual(
      expect.arrayContaining([
        "paymentReady",
        "injectedLlmResult",
        "enableLiveModel",
      ]),
    );
    expect(result.view.safety.paymentReady).toBe(false);
    expect(result.view.safety.activeApprovalCreated).toBe(false);
    expect(result.view.safety.openAiApiCalled).toBe(false);
    expect(result.view.safety.liveGateOpen).toBe(false);
  });
});

describe("D10.4 mandatory scripted LLM → Jambo dispatch", () => {
  it("scripted protocol-demo: catalog + plan validation + prepareJamboFreshHireRequest + unauthorized handoff", async () => {
    const llm = await runLlmCoordinator(
      { text: "Prepare Jambo protocol-demo fresh hire request" },
      {
        repoRoot: REPO,
        transport: createOfflineDemoTransport("protocol-demo"),
        allowLiveOpenAi: false,
      },
    );

    expect(llm.transportKind).toBe("scripted");
    expect(llm.safety.openAiApiCalled).toBe(false);
    expect(llm.safety.providerIoPerformed).toBe(false);
    // Plan path exercised tool loop (discover / evaluate / capabilities).
    expect(llm.toolCalls.length).toBeGreaterThanOrEqual(2);
    expect(
      llm.toolCalls.some((c) => c.name === "discoverProviders"),
    ).toBe(true);
    expect(
      llm.toolCalls.some((c) => c.name === "evaluateCandidates"),
    ).toBe(true);

    // Validated plan intent is protocol-demo (not historical inspect).
    expect(llm.plan?.intentKind).toBe("protocol-demo");
    expect(llm.plan?.shouldPrepareHire).toBe(false);
    expect(llm.plan?.selectedProviderKey).toBe("eip155:84532/jambo/368");

    const view = startApplicationHire(
      {
        text: "Prepare Jambo protocol-demo fresh hire request",
        requestJamboFreshHirePrep: true,
        injectedLlmResult: llm,
      },
      { repoRoot: REPO, includeFixtureQuoteHandoff: true },
    );

    expect(view.pathKind).toBe("jambo-fresh-hire-prep");
    expect(view.detectedIntent).toBe("protocol-demo");
    expect(view.evidence.historical).toBe(false);
    expect(view.jamboFreshPrep?.ok).toBe(true);
    expect(view.operatorHandoff).not.toBeNull();
    expect(view.operatorHandoff?.authorized).toBe(false);
    expect(view.safety.paymentReady).toBe(false);
    expect(view.safety.activeApprovalCreated).toBe(false);
    expect(view.safety.openAiApiCalled).toBe(false);
    expect(view.llmCoordinator?.transportKind).toBe("scripted");

    // Direct bridge still produces unauthorized prep (not a hardcoded detour label).
    const prep = prepareJamboFreshHireRequest({
      repoRoot: REPO,
      userRequest: "Prepare Jambo protocol-demo fresh hire request",
      includeFixtureQuote: true,
    });
    expect(prep.ok).toBe(true);
    if (prep.ok) {
      expect(prep.authorized).toBe(false);
      expect(prep.freshQuoteRequired).toBe(true);
      expect(prep.label).toMatch(/UNAUTHORIZED/);
    }

    const serialized = serializeApplicationHireView(view);
    expect(() => JSON.stringify(serialized)).not.toThrow();

    const lifecycle = applicationHireToLifecycle(view);
    expect(lifecycle.liveExecutionAuthorized).toBe(false);
    expect(lifecycle.livePaymentAuthorized).toBe(false);
  });

  it("server scripted mode labels SCRIPTED_OFFLINE and reaches Jambo prep", async () => {
    const result = await actionStartApplicationHire({
      text: "Prepare Jambo protocol-demo fresh hire request",
      mode: "scripted",
      scriptedScenario: "protocol-demo",
      preferredNetwork: "eip155:84532",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.routingLabel).toMatch(/SCRIPTED_OFFLINE_TRANSPORT/);
    expect(result.view.pathKind).toBe("jambo-fresh-hire-prep");
    expect(result.view.operatorHandoff).not.toBeNull();
    expect(result.openAiApiCalled).toBe(false);
    expect(result.view.safety.openAiApiCalled).toBe(false);
  });

  it("does not fake scripted label with pure hardcoded detour", () => {
    const actions = readFileSync(
      join(REPO, "src/ui/application-hire-actions.ts"),
      "utf8",
    );
    expect(actions).toMatch(/runLlmCoordinator/);
    expect(actions).toMatch(/createOfflineDemoTransport/);
    expect(actions).toMatch(/startApplicationHire/);
    expect(actions).not.toMatch(/hardcoded.?jambo.?success/i);
  });
});

describe("D10.4 safety invariants", () => {
  it("keeps live gate closed and Option B inactive", () => {
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.optionBActive).toBe(false);
    const experimental = createInactiveJamboExperimentalPermission();
    expect(experimental.active).toBe(false);
  });

  it("UI sources do not enable live OpenAI from browser", () => {
    const taskConsole = readFileSync(
      join(REPO, "components/TaskConsole.tsx"),
      "utf8",
    );
    expect(taskConsole).toMatch(/actionStartApplicationHire/);
    expect(taskConsole).not.toMatch(/enableLiveModel:\s*true/);
    expect(taskConsole).not.toMatch(/allowLiveOpenAi:\s*true/);
    expect(taskConsole).not.toMatch(/OPENAI_API_KEY/);
  });
});
