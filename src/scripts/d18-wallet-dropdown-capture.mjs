/**
 * D18.3 — Non-spending browser check of the header wallet dropdown.
 * Injects a mock EIP-1193 provider (no real wallet, no signatures, no
 * transactions, no assistant messages). Records every RPC method used.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:3091";
const OUT = process.env.OUT_DIR ?? "docs/day18/evidence/wallet-dropdown";
const CHROME =
  process.env.CHROME_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const ACCOUNT = "0xd388111111111111111111111111111111118498";
mkdirSync(OUT, { recursive: true });

const initScript = ({ account, chainHex }) => {
  const state = { chainId: chainHex, calls: [] };
  const hex = (n) => "0x" + BigInt(n).toString(16);
  window.__rpcCalls = state.calls;
  window.ethereum = {
    isMetaMask: false,
    request: async ({ method, params }) => {
      state.calls.push(method);
      switch (method) {
        case "eth_accounts":
        case "eth_requestAccounts":
          return [account];
        case "eth_chainId":
          return state.chainId;
        case "net_version":
          return String(parseInt(state.chainId, 16));
        case "eth_getBalance":
          return hex(22616000000000000n);
        case "eth_call":
          return "0x" + (10983000n).toString(16).padStart(64, "0");
        case "wallet_switchEthereumChain":
          state.chainId = params[0].chainId;
          return null;
        default:
          throw Object.assign(new Error("method not mocked: " + method), { code: -32601 });
      }
    },
    on() {},
    removeListener() {},
  };
};

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const results = {};
for (const [name, chainHex] of [["sepolia", "0x14a34"], ["wrong-network", "0x2105"]]) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.addInitScript(initScript, { account: ACCOUNT, chainHex });
  await page.goto(`${BASE}/spending-policies`, { waitUntil: "networkidle" });
  await page.getByTestId("header-wallet-connect").click();
  await page.getByTestId("header-wallet-menu").waitFor();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="header-wallet-balances"]')?.getAttribute("data-status") === "ready",
  );
  const text = await page.getByTestId("header-wallet-menu").innerText();
  const pill = await page.getByTestId("header-wallet-account").innerText();
  const href = await page.getByTestId("header-wallet-basescan").getAttribute("href");
  await page.mouse.move(300, 300);
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(OUT, `wallet-dropdown-${name}.png`), clip: { x: 640, y: 0, width: 640, height: 400 } });
  await page.keyboard.press("Escape");
  const closedByEscape = (await page.getByTestId("header-wallet-menu").count()) === 0;
  await page.getByTestId("header-wallet-account").click();
  await page.mouse.click(100, 400);
  const closedByOutside = (await page.getByTestId("header-wallet-menu").count()) === 0;
  await page.getByTestId("header-wallet-account").click();
  const copyLabel = await page.getByTestId("header-wallet-copy").getAttribute("aria-label");
  const calls = await page.evaluate(() => window.__rpcCalls);
  results[name] = { pill, text, href, closedByEscape, closedByOutside, copyLabel, rpcMethods: [...new Set(calls)] };
  await ctx.close();
}
await browser.close();
writeFileSync(join(OUT, "wallet-dropdown-check.json"), JSON.stringify(results, null, 2) + "\n");
console.log(JSON.stringify(results, null, 2));
