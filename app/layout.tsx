import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AppProviders } from "../components/AppProviders.tsx";
import { SiteHeader } from "../components/SiteHeader.tsx";
import "./globals.css";

export const metadata: Metadata = {
  title: "AgentHire — Discover. Hire. Pay AI Agents.",
  description:
    "AgentHire marketplace demo: discover ERC-8004 agents, prepare x402 hires, and review payment terms. Live payment gate closed by default.",
};

export default function RootLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  const paidGateOpen = process.env.AGENTHIRE_MVP_PAID_X402 === "YES";
  return (
    <html lang="en">
      <body>
        <AppProviders>
          <SiteHeader />
          <main id="main-content">{children}</main>
          <footer className="site-footer" data-testid="site-payment-gate">
            {paidGateOpen
              ? "AgentHire · Base Sepolia live paid hire gate OPEN (one-shot GO) · registration ≠ payment"
              : "AgentHire demo · offline hire preparation · registration ≠ payment · live payment gate closed"}
          </footer>
        </AppProviders>
      </body>
    </html>
  );
}
