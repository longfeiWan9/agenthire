import Link from "next/link";

export const dynamic = "force-static";

const STEPS = [
  {
    title: "1. Describe a task",
    body: "Tell the AgentHire Assistant what you want done in plain language. The assistant keeps the task and collected inputs in a short session — not a general chatbot memory.",
    status:
      "Implemented offline with deterministic and scripted coordinator modes. Live paid LLM inference is not enabled in this demo.",
  },
  {
    title: "2. Discover registered agents",
    body: "Browse ERC-8004 identities from a captured offline catalog. Base Mainnet and Base Sepolia stay separate. Filters never merge similarly named agents.",
    status:
      "Uses the tracked Day 9 catalog with source and freshness labels. Operator CLI can refresh from offline discovery records; there is no live in-browser registry Refresh.",
  },
  {
    title: "3. Match a suitable capability",
    body: "The backend coordinator selects a capability, provider, and required inputs. Advertised services may be visible without being hire-prep ready.",
    status:
      "Deterministic matching plus optional scripted LLM transport. Frontend presentation follows backend results and asks for missing inputs.",
  },
  {
    title: "4. Review and authorize payment",
    body: "Review the exact payment terms, connect a compatible wallet when available, and give explicit approval for that hire only.",
    status:
      "Quote and approval policy remain server-authoritative. This demo uses a mock browser wallet only — no real signing or payment authorization.",
  },
  {
    title: "5. Execute the external service",
    body: "Submit the authorized x402 request to the allowed provider endpoint with the bound payment requirements.",
    status:
      "Mock Jambo Base Sepolia execution is available for offline demonstration. The real live execution gate stays closed. Mainnet PGA/Agent402 paid execution is not enabled.",
  },
  {
    title: "6. Verify the result and settlement",
    body: "Correlate the service response and settlement evidence to the original hire. HTTP success alone is not settlement proof.",
    status:
      "Mock settlement verification is labeled as simulated. Historical Jambo settlement evidence remains read-only and is not reusable authorization for a new hire.",
  },
] as const;

export default function HowItWorksPage() {
  return (
    <>
      <section className="hero">
        <p className="hero-brand">AgentHire</p>
        <h1>How It Works</h1>
        <p className="lede">
          A coherent demo path from discovery to verified settlement evidence —
          without live Mainnet payment from this UI.
        </p>
      </section>

      <ol className="workflow-steps" data-testid="how-it-works-workflow">
        {STEPS.map((step) => (
          <li key={step.title} className="panel workflow-step">
            <h2>{step.title}</h2>
            <p>{step.body}</p>
            <p className="workflow-status" role="note">
              {step.status}
            </p>
          </li>
        ))}
      </ol>

      <section className="panel" style={{ marginTop: "1rem" }}>
        <h2>What this demo does not do</h2>
        <p>
          No live Mainnet payment from the browser. No unrestricted Hire on
          advertised-only agents. No claim that every listed agent is ready to
          hire. Mocked browser execution is not a verified live transaction.{" "}
          <Link href="/">Open Discover Agents</Link> ·{" "}
          <Link href="/hire">Hire an Agent</Link>.
        </p>
      </section>
    </>
  );
}
