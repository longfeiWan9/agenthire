/**
 * D15.3-B1 — Developer-only ERC-7710 lab status panel (?dev=1).
 * Not a marketplace listing. Never presents the lab fixture as an external seller.
 */

import {
  LAB_MODE,
  LAB_SELLER_LABEL,
  OPTION_B_ERC7710_LAB_GATE,
} from "../src/payment/erc7710-lab/constants.ts";

export function Erc7710LabDevPanel() {
  return (
    <aside
      className="callout"
      data-testid="erc7710-lab-dev-panel"
      aria-label="ERC-7710 offline lab developer notes"
    >
      <strong>Developer only — ERC-7710 offline lab</strong>
      <p>
        {LAB_SELLER_LABEL} is a local Anvil fixture for Option B experiments. It
        is not Agent402, not PGA, and not an independent external seller. Product
        autonomous payment remains closed (
        {OPTION_B_ERC7710_LAB_GATE.optionBActive ? "OPEN" : "CLOSED"}).
      </p>
      <p>
        <code>{LAB_MODE}</code>
      </p>
      <p>
        Run offline tests with{" "}
        <code>pnpm exec vitest run tests/d15.3b1-offline-erc7710.test.ts</code>{" "}
        or <code>pnpm run demo:d153b1:erc7710-lab</code>.
      </p>
    </aside>
  );
}
