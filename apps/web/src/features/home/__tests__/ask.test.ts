import { describe, expect, it } from "vitest";
import { validateAskSearch } from "../ask";

describe("?ask=1", () => {
  it("focuses the message box; anything else doesn't", () => {
    expect(validateAskSearch({ ask: 1 })).toEqual({ ask: true });
    expect(validateAskSearch({ ask: "1" })).toEqual({ ask: true });
    expect(validateAskSearch({ ask: true })).toEqual({ ask: true });
    expect(validateAskSearch({ ask: "0" })).toEqual({});
    expect(validateAskSearch({})).toEqual({});
  });
});
