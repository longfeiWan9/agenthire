/**
 * D17.2 — User-triggered unpaid catalog refresh.
 * Never auto-pays HTTP 402. Retains last-known-good on failure.
 */

import { NextResponse } from "next/server";
import { refreshDay9CatalogFrom8004scan } from "../../../../src/marketplace/discovery-8004scan-refresh.ts";
import { CLOSED_LIVE_EXECUTION_GATE } from "../../../../src/payment/execution-prep/execution-gate.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(): Promise<Response> {
  if (CLOSED_LIVE_EXECUTION_GATE.open) {
    return NextResponse.json(
      {
        ok: false,
        state: "refresh_failed",
        error: "live_execution_gate_must_remain_closed",
      },
      { status: 403 },
    );
  }

  try {
    const result = await refreshDay9CatalogFrom8004scan({
      write: true,
      pagesPerNetwork: 2,
      pageSize: 50,
      maxPerNetwork: 50,
      timeoutMs: 12_000,
    });
    return NextResponse.json({
      ok: result.ok,
      state: result.state,
      snapshotAsOf: result.snapshotAsOf,
      counts: result.counts,
      rejectedPaidDiscovery: result.rejectedPaidDiscovery,
      partialNetworkFailure: result.partialNetworkFailure,
      errors: result.errors,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/paid_discovery_http_402/.test(message)) {
      return NextResponse.json(
        {
          ok: false,
          state: "refresh_failed",
          rejectedPaidDiscovery: true,
          error: "paid_discovery_http_402_rejected",
        },
        { status: 502 },
      );
    }
    return NextResponse.json(
      {
        ok: false,
        state: "refresh_failed",
        error: "refresh_exception",
        detail: message.slice(0, 200),
      },
      { status: 500 },
    );
  }
}
