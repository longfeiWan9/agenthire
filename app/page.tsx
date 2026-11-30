import { AgentExplorerDay9 } from "../components/AgentExplorerDay9.tsx";
import { TaskConsole } from "../components/TaskConsole.tsx";
import Link from "next/link";
import { SEC_IDENTITY_CAPABILITY_ID } from "../src/adapters/quantjourney-sec-identity.ts";
import { DAY9_EXPLORER_MODE } from "../src/ui/day9-explorer.ts";
import { APPLICATION_HIRE_UI_MODE } from "../src/ui/application-hire-boundary.ts";

export const dynamic = "force-dynamic";

export default function HomePage() {
  return (
    <>
      <section className="hero" aria-label="Hero">
        <p className="hero-brand">AgentHire</p>
        <h1>Discover. Hire. Pay AI Agents.</h1>
        <p className="lede">
          Day 10.5 offline marketplace — Task Console drives the unified
          application hiring workflow; Agent Explorer lists the tracked Day 9
          provider catalog (8 providers, both networks; Jambo labeled as offline
          bridge, not blank unintegrated).
        </p>
        <div className="facts-row" aria-label="Integration facts">
          <span className="chip">D10.5 integrated validation</span>
          <span className="chip">8 Day 9 providers</span>
          <span className="chip">Mainnet + Sepolia</span>
          <span className="chip">Gate closed · Option B inactive</span>
        </div>
        <p className="mono filter-note" role="note">
          {APPLICATION_HIRE_UI_MODE}
        </p>
      </section>

      <TaskConsole />

      <AgentExplorerDay9 />

      <section className="panel" aria-labelledby="legacy-discover-heading">
        <h2 id="legacy-discover-heading">Legacy offline simulation</h2>
        <p>
          QuantJourney SEC Identity remains available as a{" "}
          <strong>legacy offline simulation</strong> path (HireJob fixtures) —
          not the Day 9/10 unified application hire flow.
        </p>
        <p className="mono" role="note">
          {DAY9_EXPLORER_MODE} · QuantJourney = LEGACY_OFFLINE_SIMULATION
        </p>
        <ul>
          <li>
            <Link
              href={`/hire/${encodeURIComponent(SEC_IDENTITY_CAPABILITY_ID)}`}
            >
              QuantJourney SEC Identity guided hire (legacy simulation)
            </Link>
          </li>
          <li>
            <Link href="/agents">Legacy marketplace agent directory</Link>{" "}
            (gitignored marketplace evidence when present on disk)
          </li>
          <li>
            <Link href="/demo">Demo narrative</Link>
          </li>
        </ul>
      </section>
    </>
  );
}
