import { Erc7710LabDevPanel } from "../../components/Erc7710LabDevPanel.tsx";
import { TaskConsole } from "../../components/TaskConsole.tsx";
import type {
  ApplicationHireUiMode,
  ScriptedDemoScenario,
} from "../../src/ui/application-hire-boundary.ts";
import { resolveHireContext } from "../../src/ui/hire-context.ts";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  example?: string;
  agent?: string;
  service?: string;
  dev?: string;
  payment?: string;
  resume?: string;
  /**
   * D15.2 — `mocked` selects offline conversational LLM.
   * D15.2-D — `live` requests server-authorized OpenAI only when env gate is YES.
   */
  assistant?: string;
  /** Dev-only PO QA fixture (`?dev=1&poQaPaymentChoice=1`). */
  poQaPaymentChoice?: string;
}>;

function parseExample(raw: string | undefined): ScriptedDemoScenario | undefined {
  if (
    raw === "wallet-facts" ||
    raw === "json-validation" ||
    raw === "protocol-demo" ||
    raw === "jambo-historical"
  ) {
    return raw;
  }
  return undefined;
}

function parseAssistantMode(
  raw: string | undefined,
): ApplicationHireUiMode | undefined {
  // `live` uses the conversational UI surface but requests live-openai server-side.
  if (raw === "live") return "mocked";
  if (raw === "mocked" || raw === "deterministic" || raw === "scripted") {
    return raw;
  }
  return undefined;
}

export default async function HireAnAgentPage({
  searchParams,
}: {
  readonly searchParams: SearchParams;
}) {
  const sp = await searchParams;
  const contextual = resolveHireContext({
    agentIdentityKey: sp.agent,
    serviceId: sp.service,
  });
  const initialContext = contextual.ok ? contextual : null;
  // Contextual hire wins over bare example deep-links.
  const example = initialContext ? undefined : parseExample(sp.example);
  const initialAssistantMode = parseAssistantMode(sp.assistant);
  const requestLiveOpenAi = sp.assistant === "live";
  // Developer surface only via explicit ?dev=1 — mocked assistant alone stays
  // a normal product conversation with a compact simulation indicator.
  const developerSurface = sp.dev === "1";
  // PO QA payment fixture is developer-only — never on the normal Hire path.
  const poQaPaymentChoice =
    developerSurface && sp.poQaPaymentChoice === "1";
  const preferAutonomous = sp.payment === "autonomous";
  const resumePending = sp.resume === "1" || preferAutonomous;

  return (
    <>
      <header className="page-heading" data-testid="hire-page-heading">
        <h1 id="hire-page-title">Hire an Agent</h1>
        <p className="lede">
          Describe what you need. AgentHire finds a suitable agent, prepares the
          hire, and guides payment — all in one conversation.
        </p>
      </header>
      {sp.agent && sp.service && !initialContext ? (
        <div
          className="callout danger"
          role="alert"
          data-testid="hire-context-rejected"
        >
          That agent/service link could not be validated for hire preparation.
          Starting a blank assistant session instead.
        </div>
      ) : null}

      {developerSurface ? <Erc7710LabDevPanel /> : null}

      <TaskConsole
        initialExample={example}
        initialContext={initialContext}
        developerSurface={developerSurface}
        initialAssistantMode={initialAssistantMode}
        requestLiveOpenAi={requestLiveOpenAi}
        poQaPaymentChoice={poQaPaymentChoice}
        preferAutonomous={preferAutonomous}
        resumePendingHire={resumePending}
      />
    </>
  );
}
