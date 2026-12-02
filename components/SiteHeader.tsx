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
          <Link href="/">Task Console</Link>
          <Link href="/#day9-explorer-heading">Agent Explorer</Link>
          <Link href="/agents">Legacy Agents</Link>
          <Link href="/categories">Categories</Link>
          <Link href="/how-it-works">How It Works</Link>
          <Link href="/demo">Demo</Link>
        </nav>
      </div>
    </header>
  );
}
