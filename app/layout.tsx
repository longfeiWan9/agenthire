import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AppProviders } from "../components/AppProviders.tsx";
import { SiteHeader } from "../components/SiteHeader.tsx";
import "./globals.css";

export const metadata: Metadata = {
  title: "AgentHire — Discover. Hire. Pay AI Agents.",
  description:
    "Discover ERC-8004 registered AI agents, prepare hires, review x402 payment terms, and pay with your approval on Base.",
};

export default function RootLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <AppProviders>
          <SiteHeader />
          <main id="main-content">{children}</main>
          <footer className="site-footer" data-testid="site-payment-gate">
            AgentHire · Discover, hire and pay AI agents on Base · Registration
            is not payment — every payment needs your approval
          </footer>
        </AppProviders>
      </body>
    </html>
  );
}
