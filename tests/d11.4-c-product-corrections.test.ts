/**
 * D11.4-C — Final product corrections & mock browser payment.
 * OFFLINE_ONLY / NO_LIVE_PAYMENT / NO_SIGNING / NO_OPENAI / NO_RPC
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { detectIntentKind } from "../src/hiring/capability-coordinator.ts";
import { refreshDay9TrackedCatalogFromOfflineSnapshot } from "../src/marketplace/day9-catalog-refresh.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";
import { actionStartApplicationHire } from "../src/ui/application-hire-actions.ts";
import { getAdvertisedCapabilitySummaryForIdentity } from "../src/ui/advertised-capabilities.ts";
import {
  createMockWalletController,
  runMockBrowserJamboExecution,
} from "../src/ui/browser-wallet-mock.ts";
import {
  listDiscoverAgents,
  DISCOVER_FEATURED_CATEGORY_IDS,
} from "../src/ui/day9-explorer.ts";
import {
  mergeStructuredInputs,
  presentGuidedAssistantReply,
} from "../src/ui/guided-hire-conversation.ts";

const REPO = process.cwd();

function read(path: string): string {
  return readFileSync(join(REPO, path), "utf8");
}

describe("D11.4-C1 discovery and visuals", () => {
  it("exposes four featured category cards and freshness labels", () => {
    const discover = listDiscoverAgents({ repoRoot: REPO });
    expect(discover.featuredCategories).toHaveLength(4);
    expect(DISCOVER_FEATURED_CATEGORY_IDS).toEqual([
      "wallet-intelligence",
      "general-purpose-utilities",
      "protocol-demonstration",
      "smart-contract-security",
    ]);
    expect(discover.freshnessLabel).toMatch(/ERC-8004 registry|cached data|snapshot/);
    expect(discover.snapshotAsOf).toMatch(/2026-/);
    expect(discover.counts.total).toBeGreaterThanOrEqual(50);

    const ui = read("components/DiscoverAgents.tsx");
    expect(ui).toMatch(/discover-broad-categories|discover-category-cards/);
    expect(ui).toMatch(/discover-freshness/);
    expect(ui).toMatch(/Refresh agents/);

    const card = read("components/AgentDiscoverCard.tsx");
    expect(card).toMatch(/discover-view-details/);
    expect(card).toMatch(/discover-card-title-row/);
  });

  it("validates offline catalog refresh without live RPC", () => {
    const dry = refreshDay9TrackedCatalogFromOfflineSnapshot({
      repoRoot: REPO,
      candidatePath: "tests/fixtures/d94a/representative-provider-inventory.json",
      write: false,
    });
    expect(dry.validation.ok).toBe(true);
    if (!dry.validation.ok) return;
    expect(dry.wrote).toBe(false);
    expect(dry.validation.providerCount).toBeGreaterThanOrEqual(50);
    expect(dry.fallbackStillValid).toBe(true);

    const bad = refreshDay9TrackedCatalogFromOfflineSnapshot({
      repoRoot: REPO,
      candidatePath: "tests/fixtures/d114c/advertised-capability-summary.json",
      write: false,
    });
    expect(bad.validation.ok).toBe(false);
    expect(bad.wrote).toBe(false);
  });

  it("restores bounded Agent402 advertised capability samples", () => {
    const summary = getAdvertisedCapabilitySummaryForIdentity(
      "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639",
      REPO,
    );
    expect(summary?.totalCapturedX402Resources).toBe(620);
    expect(summary?.hirePrepServices.some((s) => s.id === "json-validate")).toBe(
      true,
    );
    expect(
      summary?.advertisedSamples.some((s) => s.id === "unit-convert"),
    ).toBe(true);
    expect(summary?.advertisedSamples).toHaveLength(3);

    const tabs = read("components/AgentServiceTabs.tsx");
    expect(tabs).toMatch(/Hire preparation is not paid execution/);
    expect(tabs).toMatch(/advertised-service-sample/);
  });

  it("presents workflow-based How It Works", () => {
    const how = read("app/how-it-works/page.tsx");
    expect(how).toMatch(/how-it-works-workflow/);
    expect(how).toMatch(/Two ways to get started/);
    expect(how).toMatch(/Choose how you pay/);
    expect(how).toMatch(/Get your results/);
    expect(how).not.toMatch(/D10\.|test counts|git /i);
  });
});

describe("D11.4-C2 guided conversation", () => {
  it("makes backend authoritative for PO wallet phrasing", async () => {
    expect(
      detectIntentKind("Find information about a wallet on Base."),
    ).toBe("wallet-facts");

    const incomplete = await actionStartApplicationHire({
      text: "Find information about a wallet on Base.",
      mode: "deterministic",
    });
    expect(incomplete.ok).toBe(true);
    if (!incomplete.ok) return;
    expect(incomplete.view.phase).toBe("INPUT_REQUIRED");
    expect(incomplete.view.detectedIntent).toBe("wallet-facts");
    expect(incomplete.view.coordinator?.missingRequiredInputs).toContain(
      "address",
    );

    const reply = presentGuidedAssistantReply(incomplete.view);
    expect(reply.followUpQuestion).toMatch(/wallet address/i);
    expect(reply.readyForProposal).toBe(false);

    const merged = mergeStructuredInputs({
      existing: {},
      followUpText: "Please use 0x1111111111111111111111111111111111111111",
      missingRequiredInputs: ["address"],
    });
    expect(merged.inputs.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(String(merged.inputs.address).toLowerCase()).toBe(
      "0x1111111111111111111111111111111111111111",
    );

    const ready = await actionStartApplicationHire({
      text: "Find information about a wallet on Base.",
      mode: "deterministic",
      structuredInputsJson: JSON.stringify(merged.inputs),
    });
    expect(ready.ok).toBe(true);
    if (!ready.ok) return;
    expect(ready.view.pathKind).toBe("pga-draft");
    expect(ready.view.safety.paymentReady).toBe(false);
    expect(ready.view.safety.liveGateOpen).toBe(false);
  });

  it("keeps Try it / Advanced labeling and removes silent scripted forcing", () => {
    const consoleSrc = read("components/TaskConsole.tsx");
    expect(consoleSrc).toMatch(/Try it/);
    expect(consoleSrc).toMatch(/Advanced demo settings/);
    expect(consoleSrc).toMatch(/hire-chat-transcript/);
    expect(consoleSrc).not.toMatch(/setMode\("scripted"\);\s*\n\s*setText/);
    expect(consoleSrc).not.toMatch(/<summary>Demo options<\/summary>/);
    // Historical Jambo may opt into scripted explicitly; examples otherwise follow mode.
    expect(consoleSrc).toMatch(/scripted demonstration/);
  });
});

describe("D11.4-C3 mock browser wallet execution", () => {
  it("completes mock Jambo workflow while keeping the live gate closed", async () => {
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);

    const hire = await actionStartApplicationHire({
      text: "Prepare Jambo protocol-demo fresh hire request",
      mode: "deterministic",
      preferredNetwork: "eip155:84532",
    });
    expect(hire.ok).toBe(true);
    if (!hire.ok) return;
    expect(hire.view.pathKind).toBe("jambo-fresh-hire-prep");

    const wallet = createMockWalletController();
    expect(wallet.snapshot().state).toBe("disconnected");

    const missingWallet = await runMockBrowserJamboExecution({
      view: hire.view,
      wallet,
      userApprovedPayment: true,
    });
    expect(missingWallet.blockers).toContain("wallet_not_connected");

    await wallet.connect();
    wallet.setChainId(8453);
    const wrongNetwork = await runMockBrowserJamboExecution({
      view: hire.view,
      wallet,
      userApprovedPayment: true,
    });
    expect(wrongNetwork.blockers).toContain("wallet_wrong_network");

    wallet.setChainId(84532);
    const rejectedSig = await runMockBrowserJamboExecution({
      view: hire.view,
      wallet,
      userApprovedPayment: true,
      allowSignature: false,
    });
    expect(rejectedSig.phase).toBe("payment-authorization-rejected");

    const modified = await runMockBrowserJamboExecution({
      view: hire.view,
      wallet,
      userApprovedPayment: true,
      mutateAmountAtomic: "999999",
    });
    expect(modified.blockers).toContain("quote_or_payment_terms_modified");

    const injected = await runMockBrowserJamboExecution({
      view: hire.view,
      wallet,
      userApprovedPayment: true,
      clientInjectedPaymentReady: true,
    });
    expect(injected.blockers).toContain("client_injected_trust_flags_rejected");

    const ok = await runMockBrowserJamboExecution({
      view: hire.view,
      wallet,
      userApprovedPayment: true,
    });
    expect(ok.phase).toBe("settlement-verified");
    expect(ok.labeledMock).toBe(true);
    expect(ok.liveGateOpen).toBe(false);
    expect(ok.realSigningPerformed).toBe(false);
    expect(ok.livePaymentSubmitted).toBe(false);
    expect(ok.mockSettlementTxHash).toMatch(/^0xmock/);

    const dup = await runMockBrowserJamboExecution({
      view: hire.view,
      wallet,
      userApprovedPayment: true,
      consumedFingerprints: new Set([ok.approvalFingerprint!]),
    });
    expect(dup.blockers).toContain("duplicate_execution_attempt");

    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
  });

  it("blocks unsupported providers from mock browser payment", async () => {
    const hire = await actionStartApplicationHire({
      text: "Get wallet facts please",
      mode: "deterministic",
      structuredInputsJson: JSON.stringify({
        address: "0x1111111111111111111111111111111111111111",
      }),
    });
    expect(hire.ok).toBe(true);
    if (!hire.ok) return;
    const wallet = createMockWalletController();
    await wallet.connect();
    const blocked = await runMockBrowserJamboExecution({
      view: hire.view,
      wallet,
      userApprovedPayment: true,
    });
    expect(blocked.blockers).toContain(
      "unsupported_provider_for_browser_mock_execution",
    );
  });
});
