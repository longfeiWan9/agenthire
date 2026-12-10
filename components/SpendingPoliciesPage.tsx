"use client";

/**
 * Autonomous Payments route shell.
 * Primary product UX is AutonomousPaymentsPage (EIP-3009 session).
 * Legacy Anvil / ERC-7710 / Gate2 / EIP-3009 engineering panels stay behind ?dev=1.
 */

import { useEffect, useState } from "react";
import { AutonomousPaymentsPage } from "./AutonomousPaymentsPage.tsx";
import { Eip3009SessionSection } from "./Eip3009SessionSection.tsx";
import { PeriodicPermissionSection } from "./PeriodicPermissionSection.tsx";
import { Gate2PermissionPreviewSection } from "./Gate2PermissionPreviewSection.tsx";
import { SpendingPoliciesLegacyPanel } from "./SpendingPoliciesLegacyPanel.tsx";

export function SpendingPoliciesPage() {
  const [devDetails, setDevDetails] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    setDevDetails(params.get("dev") === "1");
  }, []);

  return (
    <>
      <AutonomousPaymentsPage />
      {devDetails ? (
        <div
          className="ap-dev-panel"
          data-testid="ap-dev-advanced"
          data-dev="1"
        >
          <h2 className="sp-legacy-heading">Developer controls</h2>
          <p className="sp-legacy-lede">
            Visible only with <code>?dev=1</code>. Not part of the product
            Autonomous Payments experience.
          </p>
          <Eip3009SessionSection showNegativeDemo />
          <h2
            className="sp-legacy-heading"
            data-testid="erc7710-separate-heading"
          >
            ERC-7710 periodic (separate — unchanged)
          </h2>
          <PeriodicPermissionSection devMode />
          <Gate2PermissionPreviewSection />
          <SpendingPoliciesLegacyPanel />
        </div>
      ) : null}
    </>
  );
}
