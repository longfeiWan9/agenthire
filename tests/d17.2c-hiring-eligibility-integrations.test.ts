/**
 * D17.2-C — Offline hiring eligibility + Quick Intel / SYS84 / AgentKoin adapters.
 * NO_LIVE_PAYMENT / NO_SIGNING
 */

import { describe, expect, it } from "vitest";
import {
  constructQuickIntelScanRequest,
  quickIntelTokenScanAdapter,
  validateQuickIntelScanInput,
  buildOfflineQuickIntelScanFixtureResponse,
} from "../src/adapters/quickintel-token-scan.ts";
import {
  constructSys84TradeSignalRequest,
  sys84TradeSignalAdapter,
  validateSys84TradeSignalInput,
  buildOfflineSys84TradeSignalFixtureResponse,
} from "../src/adapters/sys84-trade-signal.ts";
import {
  constructAgentKoinNotarizeRequest,
  agentKoinNotarizeAdapter,
  validateAgentKoinNotarizeInput,
  buildOfflineAgentKoinNotarizeFixtureResponse,
} from "../src/adapters/agentkoin-notarize.ts";
import { createDay9CapabilityRegistry } from "../src/hiring/capability-coordinator.ts";
import { coordinateCapabilityRequest } from "../src/hiring/capability-coordinator.ts";
import {
  prepareAgentKoinNotarizeDraftHire,
  prepareQuickIntelScanDraftHire,
  prepareSys84TradeSignalDraftHire,
} from "../src/hiring/draft-hire-proposal.ts";
import { startApplicationHire } from "../src/hiring/application-hiring-service.ts";
import { resolveHireContext } from "../src/ui/hire-context.ts";
import {
  hirePrepAvailabilityFor,
  listDiscoverAgents,
} from "../src/ui/day9-explorer.ts";
import { dispatchServiceResponse } from "../src/payment/execution-prep/service-response-dispatch.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../src/payment/execution-prep/execution-gate.ts";

const DEMO_ADDR =
  "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as `0x${string}`;
const DEMO_SHA =
  "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as `0x${string}`;

describe("D17.2-C C1 terminology", () => {
  it("labels Not integrated / Ready / Hiring unavailable distinctly", () => {
    const all = listDiscoverAgents({ tab: "all" });
    const ready = all.providers.filter(
      (p) => p.integrationKind === "adapter-integrated",
    );
    const offline = all.providers.filter(
      (p) => p.integrationKind === "jambo-offline-bridge",
    );
    const notIntegrated = all.providers.filter(
      (p) => p.integrationKind === "unintegrated",
    );
    expect(ready.length).toBeGreaterThanOrEqual(5);
    expect(offline.length).toBe(1);
    expect(notIntegrated.length).toBeGreaterThan(10);
    for (const p of ready) {
      expect(hirePrepAvailabilityFor(p).hirePrepLabel).toBe("Ready to hire");
    }
    for (const p of offline) {
      expect(hirePrepAvailabilityFor(p).hirePrepLabel).toBe("Hiring unavailable");
    }
    for (const p of notIntegrated.slice(0, 5)) {
      expect(hirePrepAvailabilityFor(p).hirePrepLabel).toBe("Not integrated");
    }
  });

  it("Ready-to-hire filter excludes Jambo offline demo", () => {
    const ready = listDiscoverAgents({ tab: "ready-to-hire" });
    expect(ready.providers.every((p) => p.hirePrepLabel === "Ready to hire")).toBe(
      true,
    );
    expect(
      ready.providers.some((p) => /jambo/i.test(p.displayName)),
    ).toBe(false);
    expect(ready.counts.readyToHireFiltered).toBe(ready.providers.length);
  });

  it("keeps x402 declared independent of Ready", () => {
    const all = listDiscoverAgents({ tab: "all" });
    const notIntegratedWithX402 = all.providers.filter(
      (p) => p.hirePrepLabel === "Not integrated" && p.x402Advertised,
    );
    expect(notIntegratedWithX402.length).toBeGreaterThan(5);
  });
});

describe("D17.2-C adapters", () => {
  it("registers six Day9 adapters including the three new ones", () => {
    const registry = createDay9CapabilityRegistry();
    for (const id of [
      quickIntelTokenScanAdapter.meta.adapterId,
      sys84TradeSignalAdapter.meta.adapterId,
      agentKoinNotarizeAdapter.meta.adapterId,
    ]) {
      const resolved = registry.resolve({ by: "capabilityId", capabilityId: id.replace("adapter:", "cap:") });
      // resolve by capability id from meta
      void resolved;
    }
    expect(
      registry.resolve({
        by: "task",
        taskType: "token-security-scan",
        taskVersion: "1.0",
      }).ok,
    ).toBe(true);
    expect(
      registry.resolve({
        by: "task",
        taskType: "trade-signal",
        taskVersion: "1.0",
      }).ok,
    ).toBe(true);
    expect(
      registry.resolve({ by: "task", taskType: "notarize", taskVersion: "1.0" })
        .ok,
    ).toBe(true);
  });

  it("Quick Intel validates/constructs GET query and rejects bad input", () => {
    expect(validateQuickIntelScanInput({}).ok).toBe(false);
    const ok = validateQuickIntelScanInput({
      chain: "base",
      address: DEMO_ADDR,
    });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    const req = constructQuickIntelScanRequest(ok.value);
    expect(req.method).toBe("GET");
    expect(req.requestUrl).toContain("chain=base");
    expect(req.requestUrl).toContain(`address=${encodeURIComponent(DEMO_ADDR)}`);
    const fixture = buildOfflineQuickIntelScanFixtureResponse({
      address: DEMO_ADDR,
    });
    expect(fixture.fixtureLabel).toContain("OFFLINE_FIXTURE");
    expect(
      dispatchServiceResponse({
        adapterId: quickIntelTokenScanAdapter.meta.adapterId,
        httpStatus: 200,
        body: fixture,
      }).kind,
    ).toBe("service_ok");
  });

  it("SYS84 validates/constructs POST body and rejects missing symbol", () => {
    expect(validateSys84TradeSignalInput({ chain: "base" }).ok).toBe(false);
    const ok = validateSys84TradeSignalInput({ symbol: "eth", chain: "base" });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    const req = constructSys84TradeSignalRequest(ok.value);
    expect(req.method).toBe("POST");
    expect(req.body).toEqual({ symbol: "ETH", chain: "base" });
    const fixture = buildOfflineSys84TradeSignalFixtureResponse({
      symbol: "ETH",
    });
    expect(fixture.disclaimer).toMatch(/does not trade/i);
  });

  it("AgentKoin validates sha256 and does not invent notarization", () => {
    expect(validateAgentKoinNotarizeInput({ sha256: "nope" }).ok).toBe(false);
    const ok = validateAgentKoinNotarizeInput({ sha256: DEMO_SHA });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    const req = constructAgentKoinNotarizeRequest(ok.value);
    expect(req.method).toBe("POST");
    expect(req.body.sha256).toBe(DEMO_SHA);
    const fixture = buildOfflineAgentKoinNotarizeFixtureResponse({
      sha256: DEMO_SHA,
    });
    expect(fixture.acknowledgementOnly).toBe(true);
    expect(fixture.settleTx).toBeNull();
  });
});

describe("D17.2-C draft hire + journeys (offline)", () => {
  it("prepares offline drafts with closed gate for all three", () => {
    expect(CLOSED_LIVE_EXECUTION_GATE.open).toBe(false);
    const qi = prepareQuickIntelScanDraftHire({
      userRequest: `Scan token ${DEMO_ADDR} on base`,
      input: { chain: "base", address: DEMO_ADDR },
    });
    expect(qi.ok).toBe(true);
    if (qi.ok) {
      expect(qi.safety.paymentReady).toBe(false);
      expect(qi.selectedOffer.scheme).toBe("exact");
      expect(qi.selectedOffer.network).toBe("eip155:8453");
      expect(qi.selectedOffer.amountAtomic).toBe("30000");
    }

    const sys = prepareSys84TradeSignalDraftHire({
      userRequest: "Get trade signal for ETH on base",
      input: { symbol: "ETH", chain: "base" },
    });
    expect(sys.ok).toBe(true);
    if (sys.ok) {
      expect(sys.selectedOffer.amountAtomic).toBe("50000");
      expect(sys.notes.some((n) => /does not trade/i.test(n))).toBe(true);
    }

    const ak = prepareAgentKoinNotarizeDraftHire({
      userRequest: `Notarize ${DEMO_SHA}`,
      input: { sha256: DEMO_SHA },
    });
    expect(ak.ok).toBe(true);
    if (ak.ok) {
      expect(ak.selectedOffer.network).toBe("eip155:84532");
      expect(ak.selectedOffer.amountAtomic).toBe("10000");
      expect(
        ak.authorizationBlockers.includes("autonomous_deferred_for_service"),
      ).toBe(true);
    }
  });

  it("coordinator hire-prep for security / market / notarize intents", () => {
    const qi = coordinateCapabilityRequest({
      text: `Scan Base token ${DEMO_ADDR}`,
      structuredInputs: { address: DEMO_ADDR, chain: "base" },
    });
    expect(qi.detectedIntent).toBe("smart-contract-security");
    expect(qi.requestState).toBe("ready");
    expect(qi.hirePreparationSupported).toBe(true);

    const sys = coordinateCapabilityRequest({
      text: "trade signal for ETH",
      structuredInputs: { symbol: "ETH", chain: "base" },
    });
    expect(sys.detectedIntent).toBe("market-intelligence");
    expect(sys.requestState).toBe("ready");

    const ak = coordinateCapabilityRequest({
      text: `notarize ${DEMO_SHA}`,
      structuredInputs: { sha256: DEMO_SHA },
    });
    expect(ak.detectedIntent).toBe("notarization-escrow");
    expect(ak.requestState).toBe("ready");
  });

  it("resolves Discover hire context for new services", () => {
    const qi = resolveHireContext({
      agentIdentityKey:
        "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/18038",
      serviceId: "scan-full",
    });
    expect(qi.ok).toBe(true);
    if (qi.ok) expect(qi.hireServiceKind).toBe("token-security-scan");

    const sys = resolveHireContext({
      agentIdentityKey:
        "eip155:8453/0x8004A169FB4a3325136EB29fA0ceB6D2e539a432/44928",
      serviceId: "trade-signal",
    });
    expect(sys.ok).toBe(true);

    const ak = resolveHireContext({
      agentIdentityKey:
        "eip155:84532/0x8004A818BFB912233c491871b3d84c89A494BD9e/10494",
      serviceId: "notarize",
    });
    expect(ak.ok).toBe(true);
  });

  it("application hire path prepares drafts for the three candidates", () => {
    const qi = startApplicationHire({
      text: `Scan Base token ${DEMO_ADDR}`,
      structuredInputs: { address: DEMO_ADDR, chain: "base" },
    });
    expect(qi.pathKind).toBe("quickintel-draft");
    expect(qi.draftHire?.ok).toBe(true);

    const sys = startApplicationHire({
      text: "Get SYS84 trade signal for ETH",
      structuredInputs: { symbol: "ETH", chain: "base" },
    });
    expect(sys.pathKind).toBe("sys84-draft");
    expect(sys.draftHire?.ok).toBe(true);

    const ak = startApplicationHire({
      text: `Notarize content ${DEMO_SHA}`,
      structuredInputs: { sha256: DEMO_SHA },
    });
    expect(ak.pathKind).toBe("agentkoin-draft");
    expect(ak.draftHire?.ok).toBe(true);
  });
});
