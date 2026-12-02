import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SiteHeader } from "../components/SiteHeader.tsx";
import "./globals.css";

export const metadata: Metadata = {
  title: "AgentHire — Discover. Hire. Pay AI Agents.",
  description:
    "Offline AgentHire marketplace demo: discover ERC-8004 agents, prepare x402 hires, and inspect historical evidence. No live payment from the browser.",
};

export default function RootLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <SiteHeader />
        <main id="main-content">{children}</main>
        <footer className="site-footer">
          AgentHire demo · offline hire preparation · registration ≠ payment ·
          live payment gate closed
        </footer>
      </body>
    </html>
  );
}
