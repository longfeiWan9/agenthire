"use client";

import { useEffect, useState } from "react";
import {
  clearWalletDiag,
  formatWalletDiagTrace,
  getWalletBuildIdentity,
  getWalletDiagEntries,
  requestWalletDiagSnapshot,
  resolveWalletDiagEnabled,
  subscribeWalletDiag,
} from "../src/ui/wallet-diagnostics.ts";

/**
 * Developer-only wallet trace panel. Renders nothing unless diagnostics were
 * explicitly enabled with `?walletDiag=1`. Never part of the normal UI.
 */
export function WalletDiagnosticsPanel() {
  const [enabled, setEnabled] = useState(false);
  const [count, setCount] = useState(0);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!resolveWalletDiagEnabled()) return;
    setEnabled(true);
    (globalThis as unknown as { __agenthireWalletTrace?: () => string }).__agenthireWalletTrace =
      formatWalletDiagTrace;
    setCount(getWalletDiagEntries().length);
    return subscribeWalletDiag(() => setCount(getWalletDiagEntries().length));
  }, []);

  if (!enabled) return null;

  const build = getWalletBuildIdentity();

  async function copy() {
    const text = formatWalletDiagTrace();
    try {
      await navigator.clipboard.writeText(text);
      setStatus(`Copied ${getWalletDiagEntries().length} entries`);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(area);
      setStatus(ok ? "Copied (fallback)" : "Copy failed — use window.__agenthireWalletTrace()");
    }
  }

  const box: React.CSSProperties = {
    position: "fixed",
    left: 12,
    bottom: 12,
    zIndex: 2147483000,
    maxWidth: 320,
    padding: "8px 10px",
    font: "12px/1.4 ui-monospace, Menlo, monospace",
    color: "#111",
    background: "#fffbe6",
    border: "1px solid #d4b106",
    borderRadius: 8,
    boxShadow: "0 4px 14px rgba(0,0,0,.18)",
  };
  const btn: React.CSSProperties = {
    font: "inherit",
    padding: "2px 8px",
    marginRight: 6,
    cursor: "pointer",
  };

  return (
    <div style={box} data-testid="wallet-diagnostics-panel">
      <div>
        <strong>Wallet diagnostics</strong> · {count} entries
      </div>
      <div data-testid="wallet-diagnostics-build">
        build {build?.commit ?? "unknown"}
        {build?.dirty === "dirty" ? " (dirty)" : ""} · {build?.builtAtIso ?? "unknown"}
      </div>
      <div style={{ marginTop: 6 }}>
        <button type="button" style={btn} onClick={() => void copy()}>
          Copy trace
        </button>
        <button type="button" style={btn} onClick={() => requestWalletDiagSnapshot("manual")}>
          Snapshot now
        </button>
        <button type="button" style={btn} onClick={() => clearWalletDiag()}>
          Clear
        </button>
      </div>
      {status ? <div>{status}</div> : null}
    </div>
  );
}
