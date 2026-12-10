"use client";

/**
 * Compact Hire demo-task entry (not a catalog section).
 * QuickNode Sepolia + Agent402 Mainnet stay reachable after removing
 * the former "Curated demo services" Hire panel.
 */

import { useMemo, useState } from "react";
import {
  buildQuickNodeJsonRpcBody,
  getCuratedDemoService,
  HIRE_DEMO_TASK_IDS,
  type CuratedDemoService,
  type HireDemoTaskId,
} from "../src/demo/curated-demo-services.ts";

export type { HireDemoTaskId };

export function HireDemoTaskEntry(props: {
  readonly initialDemoId?: HireDemoTaskId | null;
  readonly onSelectAgent402: () => void;
  readonly onSelectQuickNode: (service: CuratedDemoService) => void;
}) {
  const demos = useMemo(
    () =>
      HIRE_DEMO_TASK_IDS.map((id) => getCuratedDemoService(id)).filter(
        (s): s is CuratedDemoService => Boolean(s),
      ),
    [],
  );
  const [selectedId, setSelectedId] = useState<HireDemoTaskId | null>(
    props.initialDemoId ?? null,
  );
  const [rpcMethod, setRpcMethod] = useState<"eth_blockNumber" | "eth_chainId">(
    props.initialDemoId === "quicknode-0g-galileo-chain-id"
      ? "eth_chainId"
      : "eth_blockNumber",
  );

  const selected = selectedId ? getCuratedDemoService(selectedId) : null;
  const body =
    selected?.friendlyForm === "quicknode-latest-block"
      ? buildQuickNodeJsonRpcBody(rpcMethod)
      : null;

  return (
    <div className="hire-demo-tasks" data-testid="hire-demo-tasks">
      <p className="discreet-meta hire-demo-tasks-label">Demo tasks</p>
      <div className="example-row" aria-label="Demo tasks">
        {demos.map((s) => (
          <button
            key={s.id}
            type="button"
            className="btn soft example-chip"
            data-testid={`hire-demo-${s.id}`}
            data-network={s.network}
            data-qualification={s.qualification}
            data-active={selectedId === s.id ? "true" : "false"}
            onClick={() => {
              setSelectedId(s.id as HireDemoTaskId);
              if (s.paymentCompatible === "manual-mainnet") {
                props.onSelectAgent402();
              } else {
                props.onSelectQuickNode(s);
                if (s.id === "quicknode-0g-galileo-chain-id") {
                  setRpcMethod("eth_chainId");
                } else {
                  setRpcMethod("eth_blockNumber");
                }
              }
            }}
          >
            {s.id.startsWith("quicknode")
              ? s.title.replace("QuickNode — ", "")
              : s.title.replace("Agent402 — ", "")}
          </button>
        ))}
      </div>

      {selected?.friendlyForm === "quicknode-latest-block" ? (
        <div
          className="hire-demo-quicknode"
          data-testid="hire-demo-quicknode-form"
          data-service-id={selected.id}
        >
          <p className="discreet-meta">
            {selected.purpose} Endpoint: <code>{selected.endpoint}</code>.
            Base Sepolia — compatible with Payment Policies autonomous or manual.
          </p>
          <label className="hire-demo-method">
            Task
            <select
              data-testid="hire-demo-quicknode-method"
              value={rpcMethod}
              onChange={(e) =>
                setRpcMethod(e.target.value as "eth_blockNumber" | "eth_chainId")
              }
            >
              <option value="eth_blockNumber">Get latest block number</option>
              <option value="eth_chainId">Get chain id</option>
            </select>
          </label>
          <p className="discreet-meta">
            Request body is built for you (no raw JSON-RPC editing required):
          </p>
          <pre data-testid="hire-demo-quicknode-body">
            {JSON.stringify(body, null, 2)}
          </pre>
        </div>
      ) : null}

      {selected?.friendlyForm === "agent402-json-validation" ? (
        <div
          className="hire-demo-agent402"
          data-testid="hire-demo-agent402-note"
          data-service-id={selected.id}
        >
          <p className="discreet-meta">
            {selected.purpose} Endpoint: <code>{selected.endpoint}</code>.
            Base Mainnet manual hire only — a Sepolia autonomous session cannot
            pay it. Also reachable from Discover Agents (Agent402 #94639).
          </p>
        </div>
      ) : null}
    </div>
  );
}
