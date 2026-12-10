import { describe, expect, it } from "vitest";
import {
  friendlyActionFailure,
  isStaleServerActionError,
  STALE_SERVER_ACTION_MESSAGE,
} from "./stale-server-action.js";

describe("stale-server-action", () => {
  it("detects Next stale action ID errors", () => {
    expect(
      isStaleServerActionError(
        new Error(
          'Server Action "00f8ef4b2038dbc3b9fd91844384580f3f2504525d" was not found on the server.',
        ),
      ),
    ).toBe(true);
    expect(isStaleServerActionError(new Error("insufficient_budget"))).toBe(
      false,
    );
  });

  it("returns a friendly reload prompt", () => {
    expect(
      friendlyActionFailure(
        'Server Action "abc" was not found on the server.',
      ),
    ).toBe(STALE_SERVER_ACTION_MESSAGE);
  });
});
