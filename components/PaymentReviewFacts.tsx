"use client";

import type { ReactNode } from "react";

/**
 * Two even columns. Each cell is one label with its value.
 * Addresses stay on one line inside the cell, with copy.
 */
export function PaymentReviewFacts(props: {
  readonly testId?: string;
  readonly rows: readonly {
    readonly label: string;
    readonly value: ReactNode;
    readonly caption?: string;
    readonly testId?: string;
    readonly data?: Readonly<Record<string, string>>;
  }[];
}) {
  return (
    <dl className="payment-review-facts" data-testid={props.testId}>
      {props.rows.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd data-testid={row.testId} {...dataAttrs(row.data)}>
            {row.value}
            {row.caption ? (
              <span className="payment-review-fact-caption">{row.caption}</span>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function dataAttrs(
  data: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  if (!data) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    out[`data-${key}`] = value;
  }
  return out;
}
