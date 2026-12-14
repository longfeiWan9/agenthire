import Link from "next/link";

export default function NotFound() {
  return (
    <section className="hero">
      <p className="hero-brand">AgentHire</p>
      <h1>Page not found</h1>
      <p className="lede">
        We could not find what you were looking for. It may have moved, or the
        link may be incorrect.
      </p>
      <p>
        <Link href="/">Return to Discover Agents</Link>
      </p>
    </section>
  );
}
