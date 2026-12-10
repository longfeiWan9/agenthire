"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";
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
  return pathname === href || pathname.startsWith(`${href}/`);
}

function PrimaryNav() {
  const pathname = usePathname() || "/";
  const search = useSearchParams();
  const discoverCurrent = navCurrent(pathname, "/");
  const onHireRoute =
    pathname === "/hire" || pathname.startsWith("/hire/");
  const assistantCurrent = onHireRoute && Boolean(search.get("assistant"));
  const hireCurrent = onHireRoute && !assistantCurrent;
  const spendingCurrent = navCurrent(pathname, "/spending-policies");

  return (
    <nav className="nav" aria-label="Primary" data-testid="primary-nav">
      <Link
        href="/"
        aria-current={discoverCurrent ? "page" : undefined}
        data-active={discoverCurrent ? "true" : undefined}
        data-testid="nav-discover"
      >
        Discover
      </Link>
      <Link
        href="/hire"
        aria-current={hireCurrent ? "page" : undefined}
        data-active={hireCurrent ? "true" : undefined}
        data-testid="nav-hire"
      >
        Hire
      </Link>
      <Link
        href="/hire?assistant=deterministic"
        aria-current={assistantCurrent ? "page" : undefined}
        data-active={assistantCurrent ? "true" : undefined}
        data-testid="nav-assistant"
      >
        Assistant
      </Link>
      <Link
        href="/spending-policies"
        aria-current={spendingCurrent ? "page" : undefined}
        data-active={spendingCurrent ? "true" : undefined}
        data-testid="nav-spending-policies"
      >
        Autonomous Payments
      </Link>
    </nav>
  );
}

export function SiteHeader() {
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
            <Suspense
              fallback={
                <nav className="nav" aria-label="Primary" data-testid="primary-nav">
                  <Link href="/" data-testid="nav-discover">
                    Discover
                  </Link>
                  <Link href="/hire" data-testid="nav-hire">
                    Hire
                  </Link>
                  <Link
                    href="/hire?assistant=deterministic"
                    data-testid="nav-assistant"
                  >
                    Assistant
                  </Link>
                  <Link
                    href="/spending-policies"
                    data-testid="nav-spending-policies"
                  >
                    Autonomous Payments
                  </Link>
                </nav>
              }
            >
              <PrimaryNav />
            </Suspense>
            <HeaderWalletControl />
          </div>
        </div>
      </header>
    </>
  );
}
