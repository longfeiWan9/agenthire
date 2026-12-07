import { TaskConsole } from "../../components/TaskConsole.tsx";
import type { ScriptedDemoScenario } from "../../src/ui/application-hire-boundary.ts";
import { resolveHireContext } from "../../src/ui/hire-context.ts";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  example?: string;
  agent?: string;
  service?: string;
  dev?: string;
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
  const developerSurface = sp.dev === "1";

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

      <TaskConsole
        initialExample={example}
        initialContext={initialContext}
        developerSurface={developerSurface}
      />
    </>
  );
}
