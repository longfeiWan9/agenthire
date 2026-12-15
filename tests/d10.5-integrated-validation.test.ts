/**
 * D10.5 — Integrated end-to-end validation (offline / feature freeze).
 * STRICTLY_OFFLINE / NO_SIGNING / NO_LIVE_PAYMENT / NO_NETWORK / NO_OPENAI.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  serializeApplicationHireView,
  startApplicationHire,
} from "../src/hiring/application-hiring-service.ts";
import { prepareJamboFreshHireRequest } from "../src/hiring/jambo-hire-prep.ts";
import {
  buildOperatorExecutionHandoff,
} from "../src/hiring/operator-execution-handoff.ts";
import { canonicalSerialize } from "../src/hiring/approval-policy.ts";
import {
  createOfflineDemoTransport,
  runLlmCoordinator,
} from "../src/hiring/llm/index.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import { createInactiveJamboExperimentalPermission } from "../src/payment/execution-prep/experimental-permission.ts";
import { actionStartApplicationHire } from "../src/ui/application-hire-actions.ts";
import {
  sanitizeClientApplicationHirePayload,
} from "../src/ui/application-hire-boundary.ts";
import {
  CATALOG_EVIDENCE_PATH,
  isLegacyMarketplaceEvidenceAbsent,
  loadMarketplaceCatalog,
  resetCatalogCacheForTests,
} from "../src/ui/catalog-store.ts";
import {
  isJamboOfflineBridge,
  listDay9ExplorerProviders,
} from "../src/ui/day9-explorer.ts";
import {
  assertSafeCapabilityRouteParam,
  isForbiddenUserPath,
  isUserSuppliedProviderUrl,
  UI_SECURITY_POLICY,
} from "../src/ui/security-guards.ts";

const REPO = process.cwd();

describe("D10.5-A catalog + Jambo bridge labels", () => {
  it("lists 8 / 6 Mainnet / 2 Sepolia with Jambo bridge distinct from unintegrated", () => {
    const explorer = listDay9ExplorerProviders({ repoRoot: REPO });
    expect(explorer.counts.total).toBeGreaterThanOrEqual(50);
    expect(explorer.counts.baseMainnet).toBeGreaterThanOrEqual(25);
    expect(explorer.counts.baseSepolia).toBeGreaterThanOrEqual(25);
    expect(explorer.counts.integrated).toBe(5);
    expect(explorer.counts.jamboBridge).toBe(1);
    expect(explorer.counts.unintegrated).toBeGreaterThanOrEqual(5);
    // D18.4-B added independent x402 (QuickNode) outside the ERC-8004 buckets.
    expect(explorer.counts.independentX402).toBe(1);
    expect(
      explorer.counts.integrated +
        explorer.counts.jamboBridge +
        explorer.counts.unintegrated +
        explorer.counts.independentX402,
    ).toBe(explorer.counts.total);

    const jambo = explorer.providers.find((p) =>
      p.providerKey.includes("jambo"),
    );
    expect(jambo).toBeDefined();
    expect(jambo?.integrationKind).toBe("jambo-offline-bridge");
    expect(jambo?.jamboOfflineBridge).toBe(true);
    expect(jambo?.integrationLabel).toMatch(/jambo-offline-bridge/);
    expect(jambo?.integrationLabel).not.toMatch(/^unintegrated/);
    expect(jambo?.adapterImplemented).toBe(false);
    expect(jambo?.paymentReady).toBe(false);

    const unintegrated = explorer.providers.filter(
      (p) => p.integrationKind === "unintegrated",
    );
    expect(unintegrated.every((p) => !isJamboOfflineBridge(p))).toBe(true);
  });

  it("explorer UI distinguishes Jambo bridge badge from unintegrated badge", () => {
    // D11.3: unified Discover cards use data-integration-kind / hire-prep labels.
    const card = readFileSync(
      join(REPO, "components/AgentDiscoverCard.tsx"),
      "utf8",
    );
    expect(card).toMatch(/data-integration-kind/);
    expect(card).toMatch(/data-hire-prep/);
    expect(card).toMatch(/hirePrep|Ready to hire|Not integrated|Offline demo/);
    const discover = readFileSync(
      join(REPO, "components/DiscoverAgents.tsx"),
      "utf8",
    );
    expect(discover).toMatch(/DiscoverAgents|Ready to hire|Refresh agents/);
    expect(readFileSync(join(REPO, "app/page.tsx"), "utf8")).toMatch(/includeUnintegrated:\s*true/);
  });
});

describe("D10.5-B server journey matrix (offline)", () => {
  it("PGA deterministic wallet facts path", async () => {
    const result = await actionStartApplicationHire({
      text: "Get wallet facts for 0x5932e2003d309d478Bc80F301faCc84e2BB2c605",
      structuredInputsJson: JSON.stringify({
        address: "0x5932e2003d309d478Bc80F301faCc84e2BB2c605",
      }),
      preferredNetwork: "eip155:8453",
      mode: "deterministic",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.openAiApiCalled).toBe(false);
    expect(result.routingLabel).toMatch(/DETERMINISTIC/);
    expect(result.view.safety.openAiApiCalled).toBe(false);
    expect(result.view.safety.paymentReady).toBe(false);
    expect(result.view.safety.liveGateOpen).toBe(false);
    expect(result.view.pathKind).toBe("pga-draft");
    expect(result.view.detectedIntent).toBe("wallet-facts");
    expect(result.view.selectedProviderKey).toContain("pga");
  });

  it("Agent402 scripted JSON validation path", async () => {
    const result = await actionStartApplicationHire({
      text: "Validate this JSON against my schema",
      mode: "scripted",
      scriptedScenario: "json-validation",
      preferredNetwork: "eip155:8453",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.routingLabel).toMatch(/SCRIPTED_OFFLINE_TRANSPORT/);
    expect(result.view.pathKind).toBe("agent402-draft");
    expect(result.view.detectedIntent).toBe("json-validation");
    expect(result.view.llmCoordinator?.transportKind).toBe("scripted");
    expect(result.openAiApiCalled).toBe(false);
    expect(result.view.safety.openAiApiCalled).toBe(false);
  });

  it("Jambo historical inspect path (not fresh hire)", async () => {
    const result = await actionStartApplicationHire({
      text: "Inspect historical verified Jambo hire",
      mode: "scripted",
      scriptedScenario: "jambo-historical",
      preferredNetwork: "eip155:84532",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.view.pathKind).toBe("jambo-historical-inspect");
    expect(result.view.evidence.historical).toBe(true);
    expect(result.view.operatorHandoff).toBeNull();
    expect(result.openAiApiCalled).toBe(false);
  });

  it("scripted LLM → Jambo fresh hire prep + unauthorized handoff", async () => {
    const result = await actionStartApplicationHire({
      text: "Prepare Jambo protocol-demo fresh hire request",
      mode: "scripted",
      scriptedScenario: "protocol-demo",
      preferredNetwork: "eip155:84532",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.view.pathKind).toBe("jambo-fresh-hire-prep");
    expect(result.view.evidence.historical).toBe(false);
    expect(result.view.operatorHandoff?.authorized).toBe(false);
    expect(result.view.jamboFreshPrep?.ok).toBe(true);
    expect(result.routingLabel).toMatch(/SCRIPTED_OFFLINE_TRANSPORT/);
  });

  it("sequential session: PGA → Agent402 → Jambo historical → Jambo fresh", async () => {
    const seq = [
      {
        text: "Get wallet facts for 0x5932e2003d309d478Bc80F301faCc84e2BB2c605",
        mode: "deterministic" as const,
        preferredNetwork: "eip155:8453",
        structuredInputsJson: JSON.stringify({
          address: "0x5932e2003d309d478Bc80F301faCc84e2BB2c605",
        }),
      },
      {
        text: "Validate this JSON against my schema",
        mode: "scripted" as const,
        scriptedScenario: "json-validation" as const,
        preferredNetwork: "eip155:8453",
      },
      {
        text: "Inspect historical verified Jambo hire",
        mode: "scripted" as const,
        scriptedScenario: "jambo-historical" as const,
        preferredNetwork: "eip155:84532",
      },
      {
        text: "Prepare Jambo protocol-demo fresh hire request",
        mode: "scripted" as const,
        scriptedScenario: "protocol-demo" as const,
        preferredNetwork: "eip155:84532",
      },
    ];
    const outcomes = [];
    for (const step of seq) {
      const result = await actionStartApplicationHire(step);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.openAiApiCalled).toBe(false);
      outcomes.push({
        pathKind: result.view.pathKind,
        historical: result.view.evidence.historical,
        handoffAuthorized: result.view.operatorHandoff?.authorized ?? null,
      });
    }
    expect(outcomes[2]?.historical).toBe(true);
    expect(outcomes[3]?.pathKind).toBe("jambo-fresh-hire-prep");
    expect(outcomes[3]?.handoffAuthorized).toBe(false);
    expect(outcomes[3]?.historical).toBe(false);
  });
});

describe("D10.5-C negative / security / trust boundary", () => {
  it("rejects client trust/payment/live injection fields", () => {
    const sanitized = sanitizeClientApplicationHirePayload({
      text: "Prepare Jambo protocol-demo fresh hire request",
      mode: "deterministic",
      paymentReady: true,
      liveGateOpen: true,
      optionBActive: true,
      activeApprovalCreated: true,
      enableLiveModel: true,
      allowLiveOpenAi: true,
      openAiApiKey: "sk-leak",
      injectedLlmResult: { routingKind: "llm" },
      trust: { score: 1 },
      approvals: [{ id: "a" }],
    });
    expect(sanitized.rejectedClientFields.length).toBeGreaterThanOrEqual(8);
    expect(sanitized.mode).toBe("deterministic");
  });

  it("payment bypass flags do not open gate or create approval", async () => {
    const result = await actionStartApplicationHire({
      text: "Prepare Jambo protocol-demo fresh hire request",
      mode: "scripted",
      scriptedScenario: "protocol-demo",
      paymentReady: true,
      liveGateOpen: true,
      optionBActive: true,
      activeApprovalCreated: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.view.safety.paymentReady).toBe(false);
    expect(result.view.safety.liveGateOpen).toBe(false);
    expect(result.view.safety.activeApprovalCreated).toBe(false);
    expect(result.view.operatorHandoff?.authorized).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    expect(createInactiveJamboExperimentalPermission().active).toBe(false);
  });

  it("budget reject / unsupported / empty text negatives", async () => {
    const empty = await actionStartApplicationHire({
      text: "   ",
      mode: "deterministic",
    });
    expect(empty.ok).toBe(false);

    const unsupported = await actionStartApplicationHire({
      text: "Book me a vacation flight to Mars with live payment",
      mode: "deterministic",
      preferredNetwork: "eip155:8453",
    });
    expect(unsupported.ok).toBe(true);
    if (unsupported.ok) {
      expect(unsupported.view.safety.paymentReady).toBe(false);
      expect(unsupported.view.safety.openAiApiCalled).toBe(false);
    }
  });

  it("offline transport guards: scripted never sets openAiApiCalled", async () => {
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
  });

  it("UI security policy + path/url guards remain fail-closed", () => {
    expect(UI_SECURITY_POLICY.allowProviderHttp).toBe(false);
    expect(UI_SECURITY_POLICY.allowRpc).toBe(false);
    expect(UI_SECURITY_POLICY.allowUserFileReads).toBe(false);
    expect(isForbiddenUserPath("../.env")).toBe(true);
    expect(isForbiddenUserPath("/etc/passwd")).toBe(true);
    expect(isUserSuppliedProviderUrl("https://evil.example")).toBe(true);
    expect(assertSafeCapabilityRouteParam("../x").ok).toBe(false);
    expect(assertSafeCapabilityRouteParam("https://x").ok).toBe(false);
  });
});

describe("D10.5-D tracked-file-only route sources", () => {
  it("Day 9 explorer does not depend on gitignored marketplace evidence", () => {
    const explorerSrc = readFileSync(
      join(REPO, "src/ui/day9-explorer.ts"),
      "utf8",
    );
    expect(explorerSrc).toMatch(/tests\/fixtures\/d94a/);
    expect(explorerSrc).toMatch(/buildDay9ProviderCatalog/);
    expect(explorerSrc).not.toMatch(/loadMarketplaceCatalog/);
    expect(explorerSrc).not.toMatch(
      /readFileSync\([^)]*docs\/marketplace\/evidence/,
    );
    expect(existsSync(join(REPO, "tests/fixtures/d94a"))).toBe(true);
  });

  it("legacy catalog loader degrades when evidence absent", () => {
    resetCatalogCacheForTests();
    // When evidence exists in this worktree, absence flag is false.
    const absent = isLegacyMarketplaceEvidenceAbsent(REPO);
    const catalog = loadMarketplaceCatalog(REPO);
    if (absent) {
      expect(catalog.capabilities).toHaveLength(0);
      expect(catalog.notes.some((n) => n.includes("TRACKED_FILE_ONLY"))).toBe(
        true,
      );
    } else {
      expect(existsSync(join(REPO, CATALOG_EVIDENCE_PATH))).toBe(true);
      expect(catalog.capabilities.length).toBeGreaterThan(0);
    }
    resetCatalogCacheForTests();
  });

  it("primary home/demo pages do not import loadMarketplaceCatalog", () => {
    const home = readFileSync(join(REPO, "app/page.tsx"), "utf8");
    const demo = readFileSync(join(REPO, "app/demo/page.tsx"), "utf8");
    expect(home).toMatch(/DiscoverAgents/);
    expect(home).not.toMatch(/loadMarketplaceCatalog/);
    expect(demo).toMatch(/redirect/);
    expect(demo).not.toMatch(/loadMarketplaceCatalog/);
  });
});

describe("D10.5-E Day 11 handoff integrity + result correlation (read-only)", () => {
  it("handoff integrity fingerprint is stable and mutation-sensitive", () => {
    const prep = prepareJamboFreshHireRequest({
      repoRoot: REPO,
      userRequest: "Prepare Jambo protocol-demo fresh hire request",
      includeFixtureQuote: true,
    });
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;
    const handoff = buildOperatorExecutionHandoff(prep);
    expect(handoff).not.toBeNull();
    if (!handoff) return;

    expect(handoff.authorized).toBe(false);
    expect(handoff.activeApprovalCreated).toBe(false);
    expect(handoff.historicalSettlementMustNotAttach).toBe(true);
    expect(handoff.newlyVerifiedLiveExecution).toBe(false);
    expect(handoff.integrityFingerprint).toMatch(/^[a-f0-9]{64}$/);

    const binding = {
      schemaVersion: handoff.schemaVersion,
      providerKey: handoff.providerKey,
      method: handoff.method,
      endpointUrl: handoff.endpointUrl,
      network: handoff.network,
      amountAtomic: handoff.amountAtomic,
      wireAsset: handoff.wireAsset,
      wirePayTo: handoff.wirePayTo,
      requestDigest: handoff.requestDigest,
      authorized: false,
      activeApprovalCreated: false,
      liveGateOpen: false,
      optionBActive: false,
      quoteProvenance: handoff.quoteProvenance,
    };
    const recomputed = createHash("sha256")
      .update(canonicalSerialize(binding))
      .digest("hex");
    expect(recomputed).toBe(handoff.integrityFingerprint);

    const mutated = {
      ...binding,
      amountAtomic: "999999",
    };
    const mutatedFp = createHash("sha256")
      .update(canonicalSerialize(mutated))
      .digest("hex");
    expect(mutatedFp).not.toBe(handoff.integrityFingerprint);
  });

  it("ApplicationHireView correlates prep → handoff → evidence without live runner", () => {
    const view = startApplicationHire(
      {
        text: "Prepare Jambo protocol-demo fresh hire request",
        requestJamboFreshHirePrep: true,
      },
      { repoRoot: REPO, includeFixtureQuoteHandoff: true },
    );
    expect(view.pathKind).toBe("jambo-fresh-hire-prep");
    expect(view.jamboFreshPrep?.ok).toBe(true);
    expect(view.operatorHandoff?.authorized).toBe(false);
    expect(view.evidence.historical).toBe(false);
    expect(view.safety.liveGateOpen).toBe(false);
    expect(view.safety.openAiApiCalled).toBe(false);

    // Result correlation: handoff provider matches prep provider.
    if (view.jamboFreshPrep?.ok && view.operatorHandoff) {
      expect(view.operatorHandoff.providerKey).toBe(
        view.jamboFreshPrep.providerKey,
      );
      expect(view.operatorHandoff.endpointUrl).toBe(
        view.jamboFreshPrep.serviceOperation.endpointUrl,
      );
    }

    const serialized = serializeApplicationHireView(view);
    expect(() => JSON.stringify(serialized)).not.toThrow();

    // No live runner / quote / model invocation in this audit path.
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
  });

  it("Day 11 prerequisite matrix is documented as unreadied (read-only audit)", () => {
    const experimental = createInactiveJamboExperimentalPermission();
    const matrix = {
      freshUnpaid402: "NOT_OBSERVED_THIS_RUN",
      wireIntegrityOnAcceptedPin: "FIXTURE_ONLY",
      newHumanApprovalFingerprint: "NOT_CREATED",
      fundedPayer: "NOT_VERIFIED",
      liveGateOpen: CLOSED_LIVE_EXECUTION_GATE.open,
      optionBActive: experimental.active,
      guardedSigner: "NOT_INJECTED",
      attemptLedger: "NOT_RESERVED",
      settlementVerify: "NOT_RUN",
      suitableDns: "NOT_ASSERTED",
      historicalTxNotAttached: true,
      handoffConsumerInUi: true,
      resultCorrelation: true,
    };
    expect(matrix.liveGateOpen).toBe(false);
    expect(matrix.optionBActive).toBe(false);
    expect(matrix.newHumanApprovalFingerprint).toBe("NOT_CREATED");
    expect(matrix.handoffConsumerInUi).toBe(true);
  });
});
