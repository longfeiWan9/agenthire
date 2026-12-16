import Link from "next/link";
import { CompletedHirePreview } from "../../../components/CompletedHirePreview.tsx";
import {
  DirectHirePrepare,
  DirectHirePrepareEmpty,
} from "../../../components/DirectHirePrepare.tsx";
import {
  previewAutonomousMainnetCompletion,
  previewAutonomousSepoliaCompletion,
} from "../../../src/ui/direct-hire-autonomous-completion.ts";
import { loadStoredSelfServiceCompletion } from "../../../src/ui/stored-self-service-hire.ts";
import { resolveDirectHireContext } from "../../../src/ui/direct-hire.ts";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  agent?: string;
  service?: string;
  completed?: string;
}>;

export default async function DirectHirePreparePage({
  searchParams,
}: {
  readonly searchParams: SearchParams;
}) {
  const sp = await searchParams;
  const agent = (sp.agent ?? "").trim();
  const service = (sp.service ?? "").trim();
  if (!agent && !service) {
    return <DirectHirePrepareEmpty />;
  }
  if (
    process.env.AGENTHIRE_COMPLETED_HIRE_PREVIEW === "1" &&
    sp.completed === "stored"
  ) {
    const stored = loadStoredSelfServiceCompletion(process.cwd());
    if (!stored) {
      return (
        <section data-testid="completed-hire-missing">
          <p>The stored hire result was not found. Nothing was requested again.</p>
        </section>
      );
    }
    return (
      <CompletedHirePreview summary={stored.summary} banner={stored.banner} />
    );
  }
  const contextual = resolveDirectHireContext({
    agentIdentityKey: agent,
    serviceId: service,
  });

  if (!contextual.ok) {
    return (
      <section data-testid="direct-hire-rejected">
        <header className="page-heading">
          <h1>Prepare a Hire</h1>
          <p className="lede">
            That agent or service could not be validated for direct hire
            preparation.
          </p>
        </header>
        <div className="callout danger" role="alert">
          Reason: {contextual.reason}. No assistant conversation was started.
        </div>
        <p>
          <Link href="/">← Back to Discover Agents</Link>
          {" · "}
          <Link href="/hire">Open AI-assisted Hire an Agent</Link>
        </p>
      </section>
    );
  }

  const backHref = `/discover/${encodeURIComponent(contextual.identityKey)}`;
  const previewCompletion =
    process.env.AGENTHIRE_COMPLETED_HIRE_PREVIEW === "1"
      ? sp.completed === "autonomous-mainnet"
        ? previewAutonomousMainnetCompletion()
        : sp.completed === "autonomous-sepolia"
          ? previewAutonomousSepoliaCompletion()
          : null
      : null;

  return (
    <DirectHirePrepare
      context={contextual}
      backHref={backHref}
      initialCompletion={previewCompletion}
    />
  );
}
