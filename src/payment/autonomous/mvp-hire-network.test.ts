import { describe, expect, it } from "vitest";
import {
  isBaseSepoliaServiceNetwork,
  requiredChainIdForServiceNetwork,
  requiredNetworkLabel,
} from "./mvp-hire-network.js";

describe("mvp hire network gating", () => {
  it("maps QuickNode / Base Sepolia services to 84532 (not Mainnet)", () => {
    expect(requiredChainIdForServiceNetwork("eip155:84532")).toBe(84532);
    expect(requiredChainIdForServiceNetwork(null)).toBe(84532);
    expect(requiredChainIdForServiceNetwork(undefined)).toBe(84532);
    expect(requiredNetworkLabel(84532)).toBe("Base Sepolia");
    expect(isBaseSepoliaServiceNetwork("eip155:84532")).toBe(true);
  });

  it("maps Agent402 / Base Mainnet services to 8453 only", () => {
    expect(requiredChainIdForServiceNetwork("eip155:8453")).toBe(8453);
    expect(requiredNetworkLabel(8453)).toBe("Base Mainnet");
    expect(isBaseSepoliaServiceNetwork("eip155:8453")).toBe(false);
  });
});
