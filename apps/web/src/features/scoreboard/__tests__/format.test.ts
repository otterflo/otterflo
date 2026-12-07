import { describe, expect, it } from "vitest";
import { CAP_LABELS, dayLabel, duration, REASON_LABELS, share, STEP_LABELS } from "../format";

describe("the scoreboard's words", () => {
  it("reads durations the short way", () => {
    expect(duration(null)).toBe("—");
    expect(duration(42)).toBe("42s");
    expect(duration(95)).toBe("2m");
    expect(duration(3900)).toBe("1h 5m");
    expect(duration(7200)).toBe("2h");
    expect(duration(2 * 86400 + 4 * 3600)).toBe("2d 4h");
  });

  it("gives shares of a whole, and days in UTC", () => {
    expect(share(18, 42)).toBe("43%");
    expect(share(0, 0)).toBe("—");
    expect(dayLabel("2026-12-06")).toBe("Dec 6");
  });

  it("has words for every step, reason and cap the contract lists", () => {
    expect(Object.keys(STEP_LABELS)).toHaveLength(7);
    expect(Object.keys(REASON_LABELS)).toHaveLength(17);
    expect(Object.keys(CAP_LABELS)).toHaveLength(8);
  });
});
