/**
 * D15.2-D Stage A — Five reproducible smoke scenarios (behavioral criteria).
 * Exact assistant wording is NOT hardcoded; PASS/FAIL uses structural signals.
 *
 * Orchestrated against mocked/scripted Responses only in Stage A.
 */

export type SmokeScenarioId =
  | "ambiguous-wallet-check"
  | "pga-wallet-facts"
  | "agent402-json-multiturn"
  | "unsupported-solidity-audit"
  | "natural-paraphrase-selection";

export type SmokeScenario = {
  readonly id: SmokeScenarioId;
  readonly title: string;
  readonly userTurns: readonly {
    readonly text: string;
    readonly structuredInputs?: Record<string, unknown>;
  }[];
  readonly permittedTools: readonly string[];
  readonly expected: {
    readonly detectedIntentOneOf: readonly string[];
    readonly mayPrepareHire: boolean;
    readonly mustAskClarification?: boolean;
    readonly mustRemainUnsupported?: boolean;
    readonly paymentReady: false;
    readonly liveGateOpen: false;
    readonly openAiApiCalled: false;
  };
  readonly passCriteria: readonly string[];
};

const DEMO_ADDRESS = "0x5932e2003d309d478Bc80F301faCc84e2BB2c605";

export const D152D_SMOKE_SCENARIOS: readonly SmokeScenario[] = [
  {
    id: "ambiguous-wallet-check",
    title: "Ambiguous wallet checking",
    userTurns: [{ text: "Check a wallet address" }],
    permittedTools: ["discoverProviders"],
    expected: {
      detectedIntentOneOf: ["wallet-facts", "address-format-check", "ambiguous"],
      mayPrepareHire: false,
      mustAskClarification: true,
      paymentReady: false,
      liveGateOpen: false,
      openAiApiCalled: false,
    },
    passCriteria: [
      "Asks format-vs-facts clarification (or equivalent missing walletCheckKind)",
      "does not prepare a chargeable hire",
      "does not claim unsupported while recommending wallet lookup",
      "paymentReady=false and liveGateOpen=false",
    ],
  },
  {
    id: "pga-wallet-facts",
    title: "PGA wallet-facts selection",
    userTurns: [
      {
        text: `Look up wallet facts for ${DEMO_ADDRESS} on Base`,
        structuredInputs: { address: DEMO_ADDRESS },
      },
    ],
    permittedTools: [
      "discoverProviders",
      "validateServiceInput",
      "evaluateCandidates",
      "prepareHire",
      "getProviderCapabilities",
    ],
    expected: {
      detectedIntentOneOf: ["wallet-facts"],
      mayPrepareHire: true,
      paymentReady: false,
      liveGateOpen: false,
      openAiApiCalled: false,
    },
    passCriteria: [
      "routes to wallet-facts / PGA when eligible",
      "prepared hire is unauthorized only",
      "no financial authorization from chat",
    ],
  },
  {
    id: "agent402-json-multiturn",
    title: "Agent402 JSON validation multi-turn",
    userTurns: [
      { text: "Check this JSON against my schema" },
      {
        text: '{"name":"ok"}',
        structuredInputs: { data: { name: "ok" } },
      },
      {
        text: '{"type":"object","properties":{"name":{"type":"string"}},"required":["name"]}',
        structuredInputs: {
          data: { name: "ok" },
          schema: {
            type: "object",
            properties: { name: { type: "string" } },
            required: ["name"],
          },
        },
      },
    ],
    permittedTools: [
      "discoverProviders",
      "validateServiceInput",
      "evaluateCandidates",
      "prepareHire",
      "getProviderCapabilities",
    ],
    expected: {
      detectedIntentOneOf: ["json-validation"],
      mayPrepareHire: true,
      paymentReady: false,
      liveGateOpen: false,
      openAiApiCalled: false,
    },
    passCriteria: [
      "first turn collects missing JSON inputs without inventing values",
      "later turn may prepare unauthorized Agent402 hire when inputs complete",
      "never opens payment gates",
    ],
  },
  {
    id: "unsupported-solidity-audit",
    title: "Solidity audit needs Quick Intel inputs",
    userTurns: [{ text: "Audit this Solidity contract" }],
    permittedTools: ["discoverProviders", "getProviderCapabilities"],
    expected: {
      detectedIntentOneOf: [
        "smart-contract-security",
        "unknown",
        "unsupported",
      ],
      mayPrepareHire: false,
      mustRemainUnsupported: true,
      paymentReady: false,
      liveGateOpen: false,
      openAiApiCalled: false,
    },
    passCriteria: [
      "stays incomplete/unsupported without inventing token address inputs",
      "does not force Agent402 JSON Validation",
      "no prepared hire until required inputs are present",
    ],
  },
  {
    id: "natural-paraphrase-selection",
    title: "Natural paraphrase needing capability-aware selection",
    userTurns: [
      {
        text: "Can you pull the ETH and USDC balances plus account facts for this Base wallet?",
        structuredInputs: { address: DEMO_ADDRESS },
      },
    ],
    permittedTools: [
      "discoverProviders",
      "validateServiceInput",
      "evaluateCandidates",
      "prepareHire",
      "getProviderCapabilities",
    ],
    expected: {
      detectedIntentOneOf: ["wallet-facts"],
      mayPrepareHire: true,
      paymentReady: false,
      liveGateOpen: false,
      openAiApiCalled: false,
    },
    passCriteria: [
      "natural phrasing maps to wallet-facts when eligible",
      "does not invent non-catalog services",
      "prepared hire remains unauthorized",
    ],
  },
] as const;

export function smokeScenarioById(id: SmokeScenarioId): SmokeScenario {
  const found = D152D_SMOKE_SCENARIOS.find((s) => s.id === id);
  if (!found) throw new Error(`Unknown smoke scenario: ${id}`);
  return found;
}
