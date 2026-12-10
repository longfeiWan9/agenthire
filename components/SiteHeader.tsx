"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { HeaderWalletControl } from "./HeaderWalletControl.tsx";

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
        <rect width="24" height="24" rx="6" fill="currentColor" />
        <circle cx="9" cy="11" r="1.4" fill="#fff" />
        <circle cx="15" cy="11" r="1.4" fill="#fff" />
        <path
          d="M8.2 15.2c1.2 1.1 2.5 1.6 3.8 1.6s2.6-.5 3.8-1.6"
          stroke="#fff"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <rect x="10.2" y="4.2" width="3.6" height="2.2" rx="1" fill="#fff" />
      </svg>
    </span>
  );
}

function navCurrent(pathname: string, href: string): boolean {
  if (href === "/") {
    return pathname === "/" || pathname.startsWith("/discover");
  }
  if (href === "/hire") {
    return (
      pathname === "/hire" ||
      pathname.startsWith("/hire/") ||
      pathname === "/assistant" ||
      pathname.startsWith("/assistant/")
    );
  }
  if (href === "/spending-policies") {
    return (
      pathname === "/spending-policies" ||
      pathname.startsWith("/spending-policies/") ||
      pathname === "/payment-policies" ||
      pathname.startsWith("/payment-policies/")
    );
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SiteHeader() {
  const pathname = usePathname() || "/";
  const discoverCurrent = navCurrent(pathname, "/");
  const hireCurrent = navCurrent(pathname, "/hire");
  const policiesCurrent = navCurrent(pathname, "/spending-policies");
  const howCurrent = navCurrent(pathname, "/how-it-works");

  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <header className="site-header">
        <div className="site-header-inner">
          <Link href="/" className="brand" aria-label="AgentHire home">
            <BrandMark />
            <span className="brand-wordmark">AgentHire</span>
          </Link>
          <div className="site-header-actions">
            <nav className="nav" aria-label="Primary" data-testid="primary-nav">
              <Link
                href="/"
                aria-current={discoverCurrent ? "page" : undefined}
                data-active={discoverCurrent ? "true" : undefined}
                data-testid="nav-discover"
              >
                Discover Agents
              </Link>
              <Link
                href="/hire"
                aria-current={hireCurrent ? "page" : undefined}
                data-active={hireCurrent ? "true" : undefined}
                data-testid="nav-hire"
              >
                Hire an Agent
              </Link>
              <Link
                href="/spending-policies"
                aria-current={policiesCurrent ? "page" : undefined}
                data-active={policiesCurrent ? "true" : undefined}
                data-testid="nav-spending-policies"
              >
                Payment Policies
              </Link>
              <Link
                href="/how-it-works"
                aria-current={howCurrent ? "page" : undefined}
                data-active={howCurrent ? "true" : undefined}
                data-testid="nav-how-it-works"
              >
                How It Works
              </Link>
            </nav>
            <HeaderWalletControl />
          </div>
        </div>
      </header>
    </>
  );
}
