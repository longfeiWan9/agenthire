/**
 * D11.4-C4 — Final Product Owner UX corrections.
 * OFFLINE_ONLY / NO_LIVE_PAYMENT / NO_SIGNING / NO_OPENAI / NO_RPC
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { actionStartApplicationHire } from "../src/ui/application-hire-actions.ts";
import {
  mergeStructuredInputs,
  presentContextualHireOpening,
  presentGuidedAssistantReply,
} from "../src/ui/guided-hire-conversation.ts";
import {
  buildPrepareHireHref,
  resolveHireContext,
} from "../src/ui/hire-context.ts";
import { listDiscoverAgents } from "../src/ui/day9-explorer.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";

const REPO = process.cwd();
const AGENT402_KEY =
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/94639";
const PGA_KEY =
  "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/97015";
const JAMBO_KEY =
  "eip155:84532/0x8004A818BFB912233c491871b3d84c89A494BD9e/368";

function read(path: string): string {
  return readFileSync(join(REPO, path), "utf8");
}

describe("D11.4-C4 Discover cleanup", () => {
  it("keeps category cards/search/network and hides engineering provenance", () => {
    const discover = listDiscoverAgents({ repoRoot: REPO });
    expect(discover.featuredCategories).toHaveLength(4);
    expect(discover.freshnessLabel).toMatch(/ERC-8004 registry|cached data|snapshot/);
    expect(discover.freshnessLabel).toMatch(/Showing cached data|last updated|snapshot/);

    const ui = read("components/DiscoverAgents.tsx");
    expect(ui).toMatch(/discover-broad-categories|discover-category-cards/);
    expect(ui).toMatch(/discover-search/);
    expect(ui).toMatch(/discover-network/);
    expect(ui).toMatch(/discover-provenance/);
    expect(ui).toMatch(/discover-freshness/);
    // Provenance is collapsed, not a primary callout above category cards.
    const provenanceIdx = ui.indexOf("discover-provenance");
    const cardsIdx = Math.max(ui.indexOf("discover-broad-categories"), ui.indexOf("discover-category-cards"));
    expect(provenanceIdx).toBeGreaterThan(cardsIdx);
    expect(ui).toMatch(/Refresh agents/);
  });
});

describe("D11.4-C4 agent service tabs and contextual hire", () => {
  it("exposes unified Services list with per-service Prepare", () => {
    const detail = read("app/discover/[identityKey]/page.tsx");
    expect(detail).toMatch(/AgentServiceTabs/);
    expect(detail).toMatch(/AgentDetailsHeader/);
    expect(detail).not.toMatch(/hireActionHref/);
    // No agent-level Prepare CTA — only per-service actions in the list.
    expect(detail).not.toMatch(/className="btn-primary"[\s\S]*Prepare a hire/);
    expect(detail).not.toMatch(/href=\{hireHref\}/);

    const tabs = read("components/AgentServiceTabs.tsx");
    expect(tabs).toMatch(/Services/);
    expect(tabs).toMatch(/ready-services-empty/);
    expect(tabs).toMatch(/Preparing a hire does not pay for it/);
    expect(tabs).toMatch(/AgentServiceCard/);
    expect(tabs).toMatch(/presentOtherServiceCard/);
    // Per-service Prepare a Hire CTA + href live on the purchasable service card.
    const card = read("components/AgentServiceCard.tsx");
    expect(card).toMatch(/prepare-hire-/);
    expect(card).toMatch(/Prepare a Hire/);
    expect(card).toMatch(/service-row-highlighted/);
  });

  it("server-validates Discover→Hire context and rejects advertised-only", () => {
    const ok = resolveHireContext({
      agentIdentityKey: AGENT402_KEY,
      serviceId: "json-validate",
      repoRoot: REPO,
    });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.displayName).toMatch(/Agent402/);
    expect(ok.hireServiceKind).toBe("json-validation");
    expect(ok.requiredInputs).toEqual(["data", "schema"]);
    expect(ok.structuredInputs).toEqual({});
    expect(ok.adapterId).toMatch(/json-validation/);

    const href = buildPrepareHireHref({
      identityKey: AGENT402_KEY,
      serviceId: "json-validate",
    });
    expect(href).toContain("agent=");
    expect(href).toContain("service=json-validate");

    const advertised = resolveHireContext({
      agentIdentityKey: AGENT402_KEY,
      serviceId: "unit-convert",
      repoRoot: REPO,
    });
    expect(advertised.ok).toBe(false);

    const pga = resolveHireContext({
      agentIdentityKey: PGA_KEY,
      serviceId: "base-wallet-facts",
      repoRoot: REPO,
    });
    expect(pga.ok).toBe(true);
    if (pga.ok) {
      expect(pga.hireServiceKind).toBe("wallet-facts");
      expect(pga.requiredInputs).toEqual(["address"]);
    }

    const jambo = resolveHireContext({
      agentIdentityKey: JAMBO_KEY,
      serviceId: "protocol-demo",
      repoRoot: REPO,
    });
    expect(jambo.ok).toBe(true);

    const bogus = resolveHireContext({
      agentIdentityKey: "eip155:8453/0xabc/1",
      serviceId: "json-validate",
      repoRoot: REPO,
    });
    expect(bogus.ok).toBe(false);
  });

  it("opens contextual hire asking for JSON data then schema", () => {
    const ctx = resolveHireContext({
      agentIdentityKey: AGENT402_KEY,
      serviceId: "json-validate",
      repoRoot: REPO,
    });
    expect(ctx.ok).toBe(true);
    if (!ctx.ok) return;

    const opening = presentContextualHireOpening(ctx);
    expect(opening.stage).toBe("missing-input");
    expect(opening.followUpQuestion).toMatch(/JSON data/i);
    expect(opening.missingRequiredInputs).toContain("data");

    const afterData = mergeStructuredInputs({
      existing: {},
      followUpText: '{"hello":"world"}',
      missingRequiredInputs: ["data", "schema"],
    });
    expect(afterData.inputs.data).toEqual({ hello: "world" });
    expect(afterData.inputs.schema).toBeUndefined();

    const afterSchema = mergeStructuredInputs({
      existing: afterData.inputs,
      followUpText:
        '{"type":"object","properties":{"hello":{"type":"string"}},"required":["hello"]}',
      missingRequiredInputs: ["schema"],
    });
    expect(afterSchema.inputs.data).toEqual({ hello: "world" });
    expect(afterSchema.inputs.schema).toMatchObject({ type: "object" });
  });
});

describe("D11.4-C4 guided conversation and Find an Agent sequencing", () => {
  it("Find an Agent incomplete wallet flow stays at missing-input (no proposal)", async () => {
    const incomplete = await actionStartApplicationHire({
      text: "Find information about a wallet on Base.",
      mode: "deterministic",
    });
    expect(incomplete.ok).toBe(true);
    if (!incomplete.ok) return;
    expect(incomplete.view.phase).toBe("INPUT_REQUIRED");
    expect(incomplete.view.safety.paymentReady).toBe(false);
    expect(incomplete.view.safety.liveGateOpen).toBe(false);
    expect(incomplete.view.safety.optionBActive).toBe(false);
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);

    const reply = presentGuidedAssistantReply(incomplete.view);
    expect(reply.stage).toBe("missing-input");
    expect(reply.readyForProposal).toBe(false);
    expect(reply.followUpQuestion).toMatch(/wallet address/i);
  });

  it("places Try it below assistant and keeps conversation primary", () => {
    const consoleSrc = read("components/TaskConsole.tsx");
    const formIdx = consoleSrc.indexOf("hire-conversation-form");
    const transcriptIdx = consoleSrc.indexOf("hire-chat-transcript");
    const tryItIdx = consoleSrc.indexOf("try-it-examples");
    const advancedIdx = consoleSrc.indexOf("Advanced demo settings");
    expect(formIdx).toBeGreaterThan(-1);
    // D13.7 chat workspace: transcript above persistent composer.
    expect(formIdx).toBeGreaterThan(transcriptIdx);
    expect(tryItIdx).toBeGreaterThan(formIdx);
    expect(advancedIdx).toBeGreaterThan(tryItIdx);
    expect(consoleSrc).toMatch(/scripted demonstration/);
    expect(consoleSrc).not.toMatch(/task-wallet-address/);
    expect(consoleSrc).toMatch(/Find an Agent/);
  });

  it("hire review is human-readable without default engineering dumps", () => {
    const review = read("components/ApplicationHireReview.tsx");
    const proposalCard = read("components/HireProposalCard.tsx");
    expect(proposalCard).toMatch(
      /Prepared hire — preparing a hire does not authorize payment/,
    );
    expect(proposalCard).toMatch(/Next:/);
    expect(review).toMatch(/hire-tech-evidence/);
    expect(review).toMatch(/HireProposalCard/);
    expect(review).not.toMatch(/EvidenceViewer/);
    expect(review).not.toMatch(/evidence-ladder/);
    expect(review).not.toMatch(/simulationUpgradesLadder/);
  });
});
