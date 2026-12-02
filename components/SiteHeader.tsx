import Link from "next/link";

export function SiteHeader() {
  return (
    <header className="site-header">
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <div className="site-header-inner">
        <Link href="/" className="brand" aria-label="AgentHire home">
          AgentHire
        </Link>
        <nav className="nav" aria-label="Primary">
          <Link href="/">Discover Agents</Link>
          <Link href="/hire">Hire an Agent</Link>
          <Link href="/how-it-works">How It Works</Link>
        </nav>
      </div>
    </header>
  );
}
