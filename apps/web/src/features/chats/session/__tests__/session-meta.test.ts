import { describe, expect, it } from "vitest";
import { sessionMeta } from "../session-panel";

/* The line under the agent's name in a run's steps: its model, "Ask" for a run in Ask, whose access, what it used. */

describe("the session's line", () => {
  it("says Ask after the model for a run in Ask, and nothing for Auto", () => {
    expect(sessionMeta({ model: "Claude Sonnet 5.5", ask: true, access: "with your access", cost: "$0.12" })).toEqual(["Claude Sonnet 5.5", "Ask", "with your access", "$0.12"]);
    expect(sessionMeta({ model: "Claude Sonnet 5.5", ask: false, access: "with Sam's access", cost: null })).toEqual(["Claude Sonnet 5.5", "with Sam's access"]);
    expect(sessionMeta({ model: null, ask: true, access: null, cost: null })).toEqual(["Ask"]);
  });
});
