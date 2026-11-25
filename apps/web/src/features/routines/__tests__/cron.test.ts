import { describe, expect, it } from "vitest";
import {
  checkCron,
  daysField,
  defaultSchedule,
  describeCron,
  describeSchedule,
  nextLabels,
  nextTimes,
  scheduleCron,
  scheduleDraft,
  shortSchedule,
  toggleDay,
  withRepeat,
  zoneCity,
  zonedTime,
  type ScheduleDraft,
} from "../cron";

const draft = (patch: Partial<ScheduleDraft>): ScheduleDraft => ({ ...defaultSchedule("Europe/London"), ...patch });

describe("reading cron", () => {
  it("takes five fields with ranges, steps, lists and names", () => {
    expect(checkCron("0 9 * * 1")).toMatchObject({ ok: true, cron: "0 9 * * 1" });
    expect(checkCron("  0   8 * *   1-5 ")).toMatchObject({ ok: true, cron: "0 8 * * 1-5" });
    const read = checkCron("*/15 9-17 1,15 jan-mar mon,wed,fri");
    expect(read.ok && read.fields.minute).toEqual([0, 15, 30, 45]);
    expect(read.ok && read.fields.hour).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(read.ok && read.fields.month).toEqual([1, 2, 3]);
    expect(read.ok && read.fields.dayOfWeek).toEqual([1, 3, 5]);
    // Sunday is 0 or 7.
    expect(checkCron("0 9 * * 7")).toMatchObject({ ok: true, fields: { dayOfWeek: [0] } });
  });

  it("refuses what the API refuses", () => {
    expect(checkCron("0 9 * *").ok).toBe(false);
    expect(checkCron("0 0 9 * * 1").ok).toBe(false);
    expect(checkCron("@daily").ok).toBe(false);
    expect(checkCron("61 9 * * *").ok).toBe(false);
    expect(checkCron("0 9 * * mon-").ok).toBe(false);
    expect(checkCron("0 9 31 2 *").ok).toBe(false);
  });

  it("runs at most every five minutes", () => {
    expect(checkCron("*/5 * * * *").ok).toBe(true);
    expect(checkCron("*/4 * * * *")).toMatchObject({ ok: false, error: "A schedule may run at most every 5 minutes." });
    expect(checkCron("* 9 * * *").ok).toBe(false);
    // 9:58 and 10:01 are three minutes apart.
    expect(checkCron("1,58 9,10 * * *").ok).toBe(false);
    // Only 9 fires, so 9:58 and the next 9:01 are a day apart.
    expect(checkCron("1,58 9 * * *").ok).toBe(true);
    expect(checkCron("1,58 0,23 * * *").ok).toBe(false);
  });
});

describe("the editor's presets", () => {
  it("write cron", () => {
    expect(scheduleCron(draft({ repeat: "daily", time: "09:30" }))).toBe("30 9 * * *");
    expect(scheduleCron(draft({ repeat: "weekdays", time: "08:00" }))).toBe("0 8 * * 1-5");
    expect(scheduleCron(draft({ repeat: "weekly", time: "08:00", days: [5, 1, 3] }))).toBe("0 8 * * 1,3,5");
    expect(scheduleCron(draft({ repeat: "weekly", time: "08:00", days: [2, 3, 4, 6] }))).toBe("0 8 * * 2-4,6");
    expect(scheduleCron(draft({ repeat: "hours", everyHours: 2, time: "00:15" }))).toBe("15 */2 * * *");
    expect(scheduleCron(draft({ repeat: "hours", everyHours: 1, time: "00:00" }))).toBe("0 * * * *");
    expect(scheduleCron(draft({ repeat: "cron", cron: "  0 6  1 * * " }))).toBe("0 6 1 * *");
  });

  it("read cron back into the preset it matches", () => {
    expect(scheduleDraft("0 8 * * 1-5", "Europe/London")).toMatchObject({ repeat: "weekdays", time: "08:00", timeZone: "Europe/London" });
    expect(scheduleDraft("30 9 * * *", "UTC")).toMatchObject({ repeat: "daily", time: "09:30" });
    expect(scheduleDraft("0 8 * * 1,3,5", "UTC")).toMatchObject({ repeat: "weekly", days: [1, 3, 5] });
    expect(scheduleDraft("0 8 * * mon-fri", "UTC")).toMatchObject({ repeat: "weekdays" });
    expect(scheduleDraft("15 */2 * * *", "UTC")).toMatchObject({ repeat: "hours", everyHours: 2, time: "00:15" });
    expect(scheduleDraft("0 6 1 * *", "UTC")).toMatchObject({ repeat: "cron", cron: "0 6 1 * *" });
    expect(scheduleDraft("0 */5 * * *", "UTC")).toMatchObject({ repeat: "cron" });
  });

  it("round-trip every preset", () => {
    for (const cron of ["0 8 * * 1-5", "30 9 * * *", "0 8 * * 1,3,5", "45 */4 * * *", "0 * * * *"]) {
      expect(scheduleCron(scheduleDraft(cron, "UTC"))).toBe(cron);
    }
  });

  it("toggle days into the preset they make", () => {
    const weekdays = draft({ repeat: "weekdays", days: [1, 2, 3, 4, 5] });
    expect(toggleDay(weekdays, 6)).toMatchObject({ repeat: "weekly", days: [1, 2, 3, 4, 5, 6] });
    expect(toggleDay(toggleDay(weekdays, 6), 0)).toMatchObject({ repeat: "daily" });
    expect(toggleDay(draft({ repeat: "weekly", days: [1, 2, 3, 4] }), 5)).toMatchObject({ repeat: "weekdays" });
    // The last day stays.
    expect(toggleDay(draft({ repeat: "weekly", days: [3] }), 3)).toMatchObject({ days: [3] });
  });

  it("switch presets keeping the time", () => {
    expect(withRepeat(draft({ repeat: "weekdays", time: "07:45" }), "daily")).toMatchObject({ repeat: "daily", time: "07:45", days: [0, 1, 2, 3, 4, 5, 6] });
    expect(withRepeat(draft({ repeat: "weekdays", time: "07:45" }), "cron")).toMatchObject({ repeat: "cron", cron: "45 7 * * 1-5" });
    expect(daysField([0, 1, 2, 3, 4, 5, 6])).toBe("*");
  });
});

describe("schedules in words", () => {
  it("say the presets", () => {
    expect(describeCron("0 8 * * 1-5")).toBe("Weekdays at 8:00");
    expect(describeCron("30 9 * * *")).toBe("Every day at 9:30");
    expect(describeCron("0 9 * * 1")).toBe("Mondays at 9:00");
    expect(describeCron("0 9 * * 1,3,5")).toBe("Mon, Wed and Fri at 9:00");
    expect(describeCron("0 10 * * 0,6")).toBe("Weekends at 10:00");
    expect(describeCron("0 */2 * * *")).toBe("Every 2 hours");
    expect(describeCron("15 * * * *")).toBe("Every hour at :15");
    expect(describeCron("0 6 1 * *")).toBeNull();
  });

  it("add the place", () => {
    expect(describeSchedule("0 8 * * 1-5", "Europe/London")).toBe("Weekdays at 8:00, London");
    expect(shortSchedule("0 8 * * 1-5", "Europe/London")).toBe("Weekdays 8:00, London");
    expect(describeSchedule("0 */2 * * *", "Europe/London")).toBe("Every 2 hours");
    expect(describeSchedule("0 6 1 * *", "America/New_York")).toBe("0 6 1 * * (New York)");
    expect(zoneCity("UTC")).toBe("UTC");
    expect(zoneCity("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
  });
});

describe("next times", () => {
  // Monday 23 November 2026, 10:00 in London (GMT).
  const monday = new Date("2026-11-23T10:00:00Z");

  it("follow the schedule's time zone", () => {
    const times = nextTimes("0 8 * * 1-5", "Europe/London", monday);
    expect(times.map((time) => time.toISOString())).toEqual(["2026-11-24T08:00:00.000Z", "2026-11-25T08:00:00.000Z", "2026-11-26T08:00:00.000Z"]);
    const newYork = nextTimes("0 8 * * 1-5", "America/New_York", monday, 1);
    expect(newYork[0]!.toISOString()).toBe("2026-11-23T13:00:00.000Z");
    expect(nextLabels(times, "Europe/London")).toEqual(["Tue 24, 8:00", "Wed 25", "Thu 26"]);
  });

  it("read both day fields as either when both are set", () => {
    const times = nextTimes("0 9 1 * 1", "UTC", monday, 3).map((time) => time.toISOString().slice(0, 10));
    expect(times).toEqual(["2026-11-30", "2026-12-01", "2026-12-07"]);
  });

  it("follow daylight saving as the API does", () => {
    // 29 March 2026: London skips 01:00–02:00, so 01:30 runs at 02:30 BST (01:30 UTC).
    expect(zonedTime(2026, 3, 29, 1, 30, "Europe/London").toISOString()).toBe("2026-03-29T01:30:00.000Z");
    // 25 October 2026: 01:30 happens twice; the first is 00:30 UTC.
    expect(zonedTime(2026, 10, 25, 1, 30, "Europe/London").toISOString()).toBe("2026-10-25T00:30:00.000Z");
    expect(zonedTime(2026, 7, 1, 9, 0, "Europe/London").toISOString()).toBe("2026-07-01T08:00:00.000Z");
  });

  it("find nothing for a schedule that can't be read", () => {
    expect(nextTimes("nope", "UTC", monday)).toEqual([]);
    expect(nextTimes("0 9 * * *", "Mars/Olympus", monday)).toEqual([]);
  });
});
