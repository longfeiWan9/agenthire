import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SiteHeader } from "../components/SiteHeader.tsx";
import "./globals.css";

export const metadata: Metadata = {
  title: "AgentHire — Discover. Hire. Pay AI Agents.",
  description:
    "Offline AgentHire marketplace explorer over local capability evidence. No live provider calls, signing, or payment.",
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
          AgentHire D10.4 · OFFLINE_ONLY · Day 9 tracked catalog · Task Console
          → startApplicationHire · gate closed · Option B inactive · no live
          OpenAI / RPC / signing / payment
        </footer>
      </body>
    </html>
  );
}
