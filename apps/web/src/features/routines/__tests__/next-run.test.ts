import { describe, expect, it } from "vitest";
import { nextLine, nextOnceOn, nextStart, nextWords, noRunsLeft } from "../next-run";
import type { Routine, ScheduleTrigger, Trigger } from "../types";

const EASTERN = "America/New_York";
const CENTRAL = "America/Chicago";

const schedule = (cron: string, timeZone = EASTERN, id = "t-1"): ScheduleTrigger => ({ id, kind: "schedule", cron, timeZone, nextAt: null });

function routine(nextRunAt: string | null, triggers: Trigger[], over: Partial<Pick<Routine, "state" | "runsToday">> = {}) {
  return { state: "active" as const, nextRunAt, triggers, runsToday: 0, limits: { maxLanesAtOnce: 3, maxRunsPerDay: 24 }, ...over };
}

// Monday, December 28, 2026, 9:12 AM Eastern.
const NOW = new Date("2026-12-28T14:12:00Z");

describe("when a routine runs next", () => {
  it("says today with its time, tomorrow, a day of this week, then the date", () => {
    const daily = [schedule("0 17 * * *")];
    expect(nextWords(routine("2026-12-28T22:00:00Z", daily), NOW, EASTERN)).toBe("today at 5:00 PM");
    expect(nextWords(routine("2026-12-29T22:00:00Z", daily), NOW, EASTERN)).toBe("tomorrow");
    expect(nextWords(routine("2027-01-01T13:00:00Z", [schedule("0 8 * * 5")]), NOW, EASTERN)).toBe("on Friday");
    expect(nextWords(routine("2027-01-04T13:38:00Z", [schedule("38 8 * * 1")]), NOW, EASTERN)).toBe("on January 4");
    expect(nextWords(routine("2028-02-29T13:00:00Z", [schedule("0 8 29 2 *")]), NOW, EASTERN)).toBe("on February 29, 2028");
  });

  it("gives the time where the schedule beside it doesn't say it", () => {
    expect(nextWords(routine("2026-12-29T13:00:00Z", [schedule("0 8 * * *"), schedule("30 16 * * *", EASTERN, "t-2")]), NOW, EASTERN)).toBe("tomorrow at 8:00 AM");
    expect(nextWords(routine("2026-12-29T05:15:00Z", [schedule("15 */6 * * *")]), NOW, EASTERN)).toBe("tomorrow at 12:15 AM");
  });

  it("is in the reader's clock, and says so when the schedule goes by another", () => {
    const monday = routine("2027-01-04T13:38:00Z", [schedule("38 8 * * 1")]);
    expect(nextWords(monday, NOW, CENTRAL)).toBe("on January 4 at 7:38 AM your time");
    // Early there is the evening before here.
    expect(nextWords(routine("2026-12-29T05:30:00Z", [schedule("30 0 * * *")]), NOW, CENTRAL)).toBe("today at 11:30 PM your time");
    // Two names of one clock.
    expect(nextWords(monday, NOW, "America/Toronto")).toBe("on January 4");
  });

  it("keeps the time of the schedule when the clocks change", () => {
    const friday = new Date("2027-03-12T15:00:00Z");
    // 8:38 AM is 13:38 UTC until March 14, and 12:38 after.
    const monday = routine("2027-03-15T12:38:00Z", [schedule("38 8 * * 1")]);
    expect(nextWords(monday, friday, EASTERN)).toBe("on Monday");
    expect(nextWords(monday, friday, "UTC")).toBe("on Monday at 12:38 PM your time");
  });

  it("is nothing while it is paused, and nothing without a schedule", () => {
    expect(nextWords(routine("2026-12-28T22:00:00Z", [schedule("0 17 * * *")], { state: "paused" }), NOW, EASTERN)).toBeNull();
    expect(nextWords(routine(null, [{ id: "t-3", kind: "webhook", hookId: "h", url: "https://hooks.acme.example/h" }]), NOW, EASTERN)).toBeNull();
  });

  it("passes over what is skipped because today's runs are used up", () => {
    const hourly = routine("2026-12-28T15:00:00Z", [schedule("0 * * * *")], { runsToday: 24 });
    expect(noRunsLeft(hourly)).toBe(true);
    // The day turns at midnight in UTC, 7:00 PM Eastern.
    expect(nextStart(hourly, NOW)?.toISOString()).toBe("2026-12-29T00:00:00.000Z");
    expect(nextWords(hourly, NOW, EASTERN)).toBe("today at 7:00 PM");
    // One that comes after that runs, as the server says.
    expect(nextWords(routine("2026-12-29T13:00:00Z", [schedule("0 8 * * *")], { runsToday: 24 }), NOW, EASTERN)).toBe("tomorrow");
  });

  it("never says a time that is over", () => {
    const old = routine("2026-12-28T13:38:00Z", [schedule("38 8 * * 1")]);
    expect(nextWords(old, NOW, EASTERN)).toBe("on January 4");
    // One that is due this minute is on its way.
    expect(nextWords(routine("2026-12-28T14:11:30Z", [schedule("11 9 * * *")]), NOW, EASTERN)).toBe("today at 9:11 AM");
  });

  it("says of a paused one what turning it on would bring", () => {
    const paused = routine(null, [schedule("38 8 * * 1")], { state: "paused" });
    expect(nextWords(paused, NOW, EASTERN)).toBeNull();
    expect(nextOnceOn(paused, NOW, EASTERN)).toBe("on January 4");
    expect(nextOnceOn(routine(null, [{ id: "t-3", kind: "webhook", hookId: "h", url: "https://hooks.acme.example/h" }], { state: "paused" }), NOW, EASTERN)).toBeNull();
  });

  it("reads on a line of its own", () => {
    expect(nextLine("on January 4")).toBe("Next on January 4");
    expect(nextLine("tomorrow")).toBe("Next, tomorrow");
    expect(nextLine("today at 5:00 PM")).toBe("Next, today at 5:00 PM");
    expect(nextLine(null)).toBeNull();
  });
});
