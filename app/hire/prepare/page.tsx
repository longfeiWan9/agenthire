import Link from "next/link";
import { DirectHirePrepare } from "../../../components/DirectHirePrepare.tsx";
import { resolveDirectHireContext } from "../../../src/ui/direct-hire.ts";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  agent?: string;
  service?: string;
}>;

export default async function DirectHirePreparePage({
  searchParams,
}: {
  readonly searchParams: SearchParams;
}) {
  const sp = await searchParams;
  const contextual = resolveDirectHireContext({
    agentIdentityKey: sp.agent,
    serviceId: sp.service,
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

  return (
    <DirectHirePrepare context={contextual} backHref={backHref} />
  );
}
