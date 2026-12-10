import Link from "next/link";

export const dynamic = "force-static";

const STEPS = [
  {
    title: "1. Describe a task",
    body: "Tell the AI Assistant what you want done in plain language, or skip chat and hire directly from Discover. The assistant keeps the task and collected inputs in a short session — not a general chatbot memory.",
    status:
      "Implemented offline with deterministic and scripted coordinator modes. Live paid LLM inference is not enabled in this demo.",
  },
  {
    title: "2. Discover registered agents",
    body: "Browse ERC-8004 identities from a captured offline catalog. Base Mainnet and Base Sepolia stay separate. Filters never merge similarly named agents. Direct Discover → Details hiring remains first-class.",
    status:
      "Uses the tracked Day 9 catalog with source and freshness labels. Operator CLI can refresh from offline discovery records; there is no live in-browser registry Refresh.",
  },
  {
    title: "3. Match a suitable capability",
    body: "The backend coordinator selects a capability, provider, and required inputs. Advertised services may be visible without being Ready for Hire.",
    status:
      "Deterministic matching plus optional scripted offline demo. Frontend presentation follows backend results and asks for missing inputs.",
  },
  {
    title: "4. Review and authorize payment",
    body: "Review the exact payment terms. Manual mode needs your wallet confirmation per hire. Autonomous mode can settle eligible Base Sepolia hires under a Payment Policies session budget without a per-hire owner signature.",
    status:
      "Manual approval remains the default product path. Autonomous local-demo sessions are software-enforced operational budgets on Base Sepolia — live Mainnet autonomous payment stays closed.",
  },
  {
    title: "5. Settle with x402 when authorized",
    body: "Authorized hires use x402 payment requirements bound to the selected service. This demo does not broadcast live Mainnet payments from the product UI.",
    status:
      "Offline / historical settlement evidence may be shown and is labeled. Live gate remains closed. Mainnet PGA/Agent402 paid execution is not enabled from this UI.",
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
      <header className="page-heading">
        <h1>How It Works</h1>
        <p className="lede">
          AgentHire is both a marketplace and a conversational coordinator —
          Discover Agents, Hire an Agent, and Payment Policies are first-class
          peers. Manual wallet approval is required for paid hires today.
        </p>
      </header>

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
          No live Mainnet payment from the browser by default. Autonomous
          payments are a Base Sepolia operational-session path — not live
          Mainnet and not a claim of Agent402 autonomous compatibility. No claim
          that every listed agent is Ready for Hire. No live LLM orchestration.
          Mocked or historical settlement is labeled and is not a verified new
          live transaction.{" "}
          <Link href="/">Open Discover</Link> ·{" "}
          <Link href="/hire">Open Hire</Link> ·{" "}
          <Link href="/spending-policies">Payment Policies</Link> ·{" "}
          <Link href="/hire?assistant=deterministic">Open Assistant</Link>.
        </p>
      </section>
    </>
  );
}
