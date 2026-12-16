"use client";

import { useState } from "react";

/**
 * Full address on one line, with copy. The hex does not break mid-value.
 */
export function CopyableCompactAddress(props: {
  readonly address: string | null;
  readonly emptyLabel?: string;
  readonly testId?: string;
}) {
  const [copied, setCopied] = useState(false);
  const address = props.address?.trim() || null;

  if (!address) {
    return (
      <span data-testid={props.testId}>{props.emptyLabel ?? "—"}</span>
    );
  }

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(address!);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
  }

  return (
    <span className="compact-address" data-testid={props.testId}>
      <span className="mono compact-address-text" title={address}>
        {address}
      </span>
      <button
        type="button"
        className="btn ghost compact-address-copy"
        onClick={() => void onCopy()}
        data-testid={
          props.testId ? `${props.testId}-copy` : "compact-address-copy"
        }
        aria-label="Copy address"
        title={address}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}
