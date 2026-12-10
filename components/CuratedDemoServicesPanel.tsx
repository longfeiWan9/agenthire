"use client";

/**
 * Curated demo services for Final MVP Hire — not a broad untested catalog.
 */

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  buildQuickNodeJsonRpcBody,
  listCuratedDemoServices,
  type CuratedDemoService,
} from "../src/demo/curated-demo-services.ts";

function NetworkBadge(props: { readonly network: CuratedDemoService["network"] }) {
  const sepolia = props.network === "base-sepolia";
  return (
    <span
      className={sepolia ? "ap-status-chip ap-status-active" : "ap-status-chip"}
      data-testid="curated-network-badge"
    >
      {sepolia ? "Base Sepolia" : "Base Mainnet"}
    </span>
  );
}

export function CuratedDemoServicesPanel() {
  const services = useMemo(() => listCuratedDemoServices(), []);
  const [selectedId, setSelectedId] = useState(services[0]?.id ?? "");
  const selected = services.find((s) => s.id === selectedId) ?? services[0];
  const [rpcMethod, setRpcMethod] = useState<"eth_blockNumber" | "eth_chainId">(
    "eth_blockNumber",
  );

  const body =
    selected?.friendlyForm === "quicknode-latest-block"
      ? buildQuickNodeJsonRpcBody(rpcMethod)
      : null;

  return (
    <section
      className="card curated-demo-panel"
      data-testid="curated-demo-services"
      aria-labelledby="curated-demo-title"
    >
      <h2 id="curated-demo-title">Curated demo services</h2>
      <p className="discreet-meta">
        Stable demo tasks only — not a catalog of thousands of untested agents.
        Availability labels are explicit about network and payment compatibility.
      </p>

      <ul className="curated-demo-list">
        {services.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              className="curated-demo-item"
              data-testid={`curated-service-${s.id}`}
              data-active={selected?.id === s.id ? "true" : "false"}
              data-network={s.network}
              data-qualification={s.qualification}
              onClick={() => setSelectedId(s.id)}
            >
              <strong>{s.title}</strong>
              <NetworkBadge network={s.network} />
              <span className="discreet-meta">{s.purpose}</span>
            </button>
          </li>
        ))}
      </ul>

      {selected ? (
        <div
          className="curated-demo-detail"
          data-testid="curated-service-detail"
          data-service-id={selected.id}
        >
          <p>
            <strong>What it does:</strong> {selected.purpose}
          </p>
          <p className="discreet-meta">{selected.notes}</p>
          <p className="discreet-meta">
            Endpoint: <code>{selected.endpoint}</code>
          </p>
          <p
            className="discreet-meta"
            data-testid="curated-payment-compatibility"
            data-compatible={selected.paymentCompatible}
          >
            Payment:{" "}
            {selected.paymentCompatible === "autonomous-sepolia"
              ? "Compatible with Base Sepolia Payment Policies (autonomous or manual)."
              : selected.paymentCompatible === "manual-mainnet"
                ? "Base Mainnet manual hire only — a Sepolia autonomous session cannot pay it."
                : "Compatibility unverified."}
          </p>

          {selected.friendlyForm === "quicknode-latest-block" ? (
            <div
              className="curated-friendly-form"
              data-testid="curated-quicknode-form"
            >
              <label>
                Task
                <select
                  data-testid="curated-quicknode-method"
                  value={rpcMethod}
                  onChange={(e) =>
                    setRpcMethod(
                      e.target.value as "eth_blockNumber" | "eth_chainId",
                    )
                  }
                >
                  <option value="eth_blockNumber">Get latest block number</option>
                  <option value="eth_chainId">Get chain id</option>
                </select>
              </label>
              <p className="discreet-meta">
                Request body is built for you (no raw JSON-RPC editing required):
              </p>
              <pre data-testid="curated-quicknode-body">
                {JSON.stringify(body, null, 2)}
              </pre>
              <Link
                className="primary-button ap-cta"
                href={`/hire?assistant=deterministic&demo=${selected.id}&method=${rpcMethod}`}
                data-testid="curated-start-hire"
              >
                Continue in Hire →
              </Link>
            </div>
          ) : null}

          {selected.friendlyForm === "agent402-json-validation" ? (
            <div data-testid="curated-agent402-form">
              <p className="discreet-meta">
                Use Hire with a JSON validation task. Manual Base Mainnet payment
                only.
              </p>
              <Link
                className="primary-button ap-cta"
                href="/hire?assistant=deterministic&demo=agent402-json-validation"
                data-testid="curated-start-hire-mainnet"
              >
                Open Hire (Mainnet manual) →
              </Link>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
