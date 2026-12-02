import { TaskConsole } from "../../components/TaskConsole.tsx";
import type { ScriptedDemoScenario } from "../../src/ui/application-hire-boundary.ts";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  example?: string;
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
  const example = parseExample(sp.example);

  return (
    <>
      <section className="hero" aria-label="Hero">
        <p className="hero-brand">AgentHire</p>
        <h1>Hire an Agent</h1>
        <p className="lede">
          Describe a task. AgentHire Assistant recommends an agent, collects
          needed inputs, and prepares an offline hire for review — never a live
          payment from this page.
        </p>
      </section>

      <TaskConsole initialExample={example} />
    </>
  );
}
