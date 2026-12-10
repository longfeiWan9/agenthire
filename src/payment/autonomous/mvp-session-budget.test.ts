import { describe, expect, it } from "vitest";
import {
  budgetSoftWarning,
  MVP_DEFAULT_BUDGET_ATOMIC,
  parseUsdcToAtomic,
} from "./mvp-session-budget.js";

describe("mvp-session-budget", () => {
  it("parses recommended default and custom amounts", () => {
    expect(parseUsdcToAtomic("0.001")).toEqual({
      ok: true,
      atomic: MVP_DEFAULT_BUDGET_ATOMIC,
      human: "0.001",
    });
    const five = parseUsdcToAtomic("0.005");
    expect(five.ok).toBe(true);
    if (five.ok) expect(five.atomic).toBe(5000n);
    const large = parseUsdcToAtomic("1.25");
    expect(large.ok).toBe(true);
    if (large.ok) expect(large.atomic).toBe(1_250_000n);
  });

  it("rejects invalid amounts", () => {
    expect(parseUsdcToAtomic("").ok).toBe(false);
    expect(parseUsdcToAtomic("0").ok).toBe(false);
    expect(parseUsdcToAtomic("-1").ok).toBe(false);
    expect(parseUsdcToAtomic("1.1234567").ok).toBe(false);
    expect(parseUsdcToAtomic("abc").ok).toBe(false);
  });

  it("soft-warns large demo budgets without blocking", () => {
    expect(budgetSoftWarning(1000n)).toBeNull();
    expect(budgetSoftWarning(1_000_000n)).toMatch(/demo session wallet/i);
  });
});
