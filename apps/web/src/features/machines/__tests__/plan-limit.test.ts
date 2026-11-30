import { describe, expect, it } from "vitest";
import { planLimitLine, planLimitOf } from "../plan-limit";

const NOW = new Date("2026-11-28T12:00:00Z");

describe("a run that hit the Claude plan's limit", () => {
  it("reads planLimit from run.failed, and nothing else", () => {
    expect(planLimitOf({ error: "x", planLimit: { window: "five_hour", resetsAt: "2026-11-28T15:40:00.000Z" } })).toEqual({ window: "five_hour", resetsAt: "2026-11-28T15:40:00.000Z" });
    expect(planLimitOf({ error: "x" })).toBeNull();
    expect(planLimitOf({ planLimit: { resetsAt: "2026-11-28T15:40:00.000Z" } })).toBeNull();
  });

  it("says which limit, and when it resets in the reader's zone", () => {
    expect(planLimitLine({ window: "five_hour", resetsAt: "2026-11-28T15:40:00.000Z" }, NOW, "UTC")).toBe("Your Claude plan's 5-hour limit ran out · resets 3:40 PM");
    expect(planLimitLine({ window: "seven_day", resetsAt: "2026-11-29T09:00:00.000Z" }, NOW, "UTC")).toBe("Your Claude plan's weekly limit ran out · resets tomorrow 9:00 AM");
    expect(planLimitLine({ window: "seven_day_opus", resetsAt: null }, NOW, "UTC")).toBe("Your Claude plan's weekly Opus limit ran out");
    expect(planLimitLine({ window: "five_hour", resetsAt: "2026-11-28T10:00:00.000Z" }, NOW, "UTC")).toBe("Your Claude plan's 5-hour limit ran out");
  });
});
