/**
 * D14.2/D14.3 — Bootstrap local anvil + spending stack for PO browser QA.
 * LOCAL_ANVIL_ONLY / NO_LIVE_PAYMENT / NO_PO_REAL_KEY
 *
 * Usage: pnpm demo:d142:po-qa-bootstrap
 * Leaves anvil running; prints wallet + URL handoff hints.
 */

import {
  ensureLocalDemoRuntime,
  snapshotLocalDemoStack,
} from "../payment/autonomous/local-demo-runtime.ts";
import { clearSpendingPreferences } from "../payment/autonomous/spending-policy-store.ts";

async function main(): Promise<void> {
  // Fresh prefs so PO starts from Manual default.
  clearSpendingPreferences();
  const handles = await ensureLocalDemoRuntime({ port: 8555 });
  const stack = snapshotLocalDemoStack(handles);
  const handoff = {
    ok: true,
    mode: "LOCAL_DEMO / LOCAL_CHAIN / NO_LIVE_SIGNING / NO_LIVE_PAYMENT",
    url: "http://127.0.0.1:3022/hire",
    howItWorks: "http://127.0.0.1:3022/how-it-works",
    stack,
    wallet: {
      network: "Local Anvil — chainId 31337 (NOT Mainnet, NOT Sepolia)",
      rpcUrl: stack.rpcUrl,
      ownerAccount:
        "Foundry Account #0 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      note: "Use ONLY this isolated anvil test account in a throwaway wallet profile. Never import a real/funded private key. Autonomous settles do not need an owner signature.",
    },
    next: "Start UI with: AGENTHIRE_LLM_MODE=deterministic pnpm exec next dev -p 3022",
  };
  console.log(JSON.stringify(handoff, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
