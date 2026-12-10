import { describe, expect, it } from "vitest";
import { scanMvpActionSecrets } from "./mvp-action-secret-scan.js";

const TX =
  "0x9139b584068e5bb8b7938ec11e3274bf48c1087ebf658b794c62a86b7ad8d0bd";

describe("mvp action secret scan", () => {
  it("allows x402 settle.transaction public tx hash", () => {
    expect(() =>
      scanMvpActionSecrets({
        ok: true,
        data: {
          txHash: TX,
          runner: { settlement: { transaction: TX, success: true } },
        },
      }),
    ).not.toThrow();
  });

  it("refuses privateKey and unlabeled secret-like fields", () => {
    expect(() =>
      scanMvpActionSecrets({ privateKey: TX }),
    ).toThrow(/REFUSING_SECRET_LEAK/);
    expect(() =>
      scanMvpActionSecrets({ mystery: TX }),
    ).toThrow(/REFUSING_SECRET_LEAK_FIELD:mystery/);
  });
});
