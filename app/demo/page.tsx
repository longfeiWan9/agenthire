import Link from "next/link";
import { SEC_IDENTITY_CAPABILITY_ID } from "../../src/adapters/quantjourney-sec-identity.ts";
import { VERTICAL_SLICE_SCENARIOS } from "../../src/ui/vertical-slice-scenarios.ts";
import { APPLICATION_HIRE_UI_MODE } from "../../src/ui/application-hire-boundary.ts";
import { DAY9_EXPLORER_MODE } from "../../src/ui/day9-explorer.ts";

export const dynamic = "force-static";

export default function DemoPage() {
  return (
    <>
      <section className="hero">
        <p className="hero-brand">AgentHire</p>
        <h1>Offline demo</h1>
        <p className="lede">
          D10.4 unified application hiring on the existing marketplace UI —
          Task Console + Day 9 Agent Explorer. Legacy QuantJourney HireJob
          simulation remains available and labeled separately.
        </p>
        <p className="mono filter-note" role="note">
          {APPLICATION_HIRE_UI_MODE}
        </p>
      </section>

      <section className="panel">
        <h2>Primary D10.4 path</h2>
        <ol>
          <li>
            Open <Link href="/">Task Console</Link> — default deterministic
            coordinator, or explicit scripted offline model demo (zero OpenAI
            API calls).
          </li>
          <li>
            Run the scripted <span className="mono">protocol-demo</span>{" "}
            scenario: LLM tools → Day 9 catalog → validated plan →{" "}
            <span className="mono">prepareJamboFreshHireRequest</span> →
            unauthorized operator handoff.
          </li>
          <li>
            Review ApplicationHireView in LifecycleStrip / EvidenceViewer —
            historical ≠ new hire; approval/execution not live-capable.
          </li>
          <li>
            Browse <Link href="/#day9-explorer-heading">Day 9 Agent Explorer</Link>{" "}
            — 8 providers, both networks, unintegrated visible. Source: tracked{" "}
            <span className="mono">tests/fixtures/d94a</span> (
            <span className="mono">{DAY9_EXPLORER_MODE}</span>).
          </li>
        </ol>
        <div className="callout danger">
          No live OpenAI, provider I/O, RPC, signing, or payment. Gate closed.
          Option B inactive. Operator handoff does not authorize execution.
        </div>
      </section>

      <section className="panel">
        <h2>Legacy QuantJourney offline scenarios (D8.1)</h2>
        <p className="mono" role="note">
          LEGACY_OFFLINE_SIMULATION — HireJob fixtures only
        </p>
        <ol className="scenario-list" data-testid="vertical-slice-scenarios">
          {VERTICAL_SLICE_SCENARIOS.map((s, index) => (
            <li key={s.id}>
              <h3>
                {index + 1}. {s.title}
              </h3>
              <p className="mono">
                id={s.id}; phase={s.phase}
              </p>
              <p>
                <Link href={s.route}>Open route</Link>
              </p>
              <ul>
                {s.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ul>
              <p className="mono">
                expect: {s.expectedSignals.join(" · ")}
              </p>
            </li>
          ))}
        </ol>
      </section>

      <section className="panel">
        <h2>Suggested happy path</h2>
        <ol>
          <li>
            <Link href="/">Task Console</Link> — scripted protocol-demo Jambo
            fresh-hire prep (unauthorized).
          </li>
          <li>
            Compare with{" "}
            <Link
              href={`/hire/${encodeURIComponent(SEC_IDENTITY_CAPABILITY_ID)}`}
            >
              QuantJourney legacy simulation
            </Link>
            .
          </li>
          <li>
            CLI: <span className="mono">pnpm demo:unified-hire-workflow</span>,{" "}
            <span className="mono">pnpm demo:llm-coordinator</span>,{" "}
            <span className="mono">pnpm inspect:day9-catalog</span>.
          </li>
        </ol>
      </section>
    </>
  );
}
