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
  /** D15.2 — `mocked` selects offline conversational LLM (not real OpenAI). */
  assistant?: string;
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
  // Developer surface for mode toggles; also open when assistant=mocked so PO
  // can see the MOCKED_LLM badge without hunting.
  const developerSurface = sp.dev === "1" || initialAssistantMode === "mocked";

  return (
    <>
      <header className="page-heading" data-testid="hire-page-heading">
        <h1 id="hire-page-title">Hire an Agent</h1>
        <p className="lede">
          Describe a task or continue from Discover. Choose Manual or Autonomous
          payment before you authorize a hire. Manage budgets on Spending
          Policies — not on this page.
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
      {initialAssistantMode === "mocked" ? (
        <div
          className="callout"
          role="status"
          data-testid="hire-mocked-llm-banner"
        >
          Mocked conversational LLM is on (D15.2 offline). This is not a real
          OpenAI call. Prepared hire ≠ payment.
        </div>
      ) : null}

      <TaskConsole
        initialExample={example}
        initialContext={initialContext}
        developerSurface={developerSurface}
        initialAssistantMode={initialAssistantMode}
      />
    </>
  );
}
