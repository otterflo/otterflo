import { afterEach, describe, expect, it, vi } from "vitest";
import { atTime, clockTime, dayGroups, dayHeading, dayLine, dayTitle, dueDay, momentTitle, pageTime, rowTime, runTime, sinceTitle, withZone, zoneName } from "../time";

// Local times, as people read them: Monday, December 28, 2026, 9:00 AM.
const NOW = new Date(2026, 11, 28, 9, 0);
const at = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString();

describe("when something happened", () => {
  it("is a clock time today", () => {
    expect(rowTime(at(2026, 11, 28, 8, 12), NOW)).toBe("8:12 AM");
    expect(pageTime(at(2026, 11, 28, 0, 1), NOW)).toBe("12:01 AM");
  });

  it("is the weekday within the week, yesterday included, with the time where there is room", () => {
    expect(rowTime(at(2026, 11, 27, 23, 59), NOW)).toBe("Sun");
    expect(pageTime(at(2026, 11, 27, 16, 40), NOW)).toBe("Sun 4:40 PM");
    expect(pageTime(at(2026, 11, 22, 0, 0), NOW)).toBe("Tue 12:00 AM");
  });

  it("is the date from a week back, never a weekday that could be today's", () => {
    expect(rowTime(at(2026, 11, 21, 23, 59), NOW)).toBe("Dec 21");
    expect(pageTime(at(2026, 11, 3, 10, 0), NOW)).toBe("Dec 3");
    expect(pageTime(at(2025, 11, 3, 10, 0), NOW)).toBe("Dec 3, 2025");
  });

  it("names a day ahead the same way, for what is planned", () => {
    expect(rowTime(at(2026, 11, 29, 8, 0), NOW)).toBe("Tue");
    expect(pageTime(at(2027, 0, 3, 8, 0), NOW)).toBe("Sun 8:00 AM");
    expect(pageTime(at(2027, 0, 4, 8, 0), NOW)).toBe("Jan 4, 2027");
  });

  it("reads a clock a little ahead of this one as today, past midnight too, and nothing as nothing", () => {
    expect(rowTime(at(2026, 11, 28, 9, 2), NOW)).toBe("9:02 AM");
    const late = new Date(2026, 11, 28, 23, 58);
    expect(rowTime(at(2026, 11, 29, 0, 1), late)).toBe("12:01 AM");
    expect(dayTitle(at(2026, 11, 29, 0, 1), late)).toBe("Today");
    expect(rowTime(null, NOW)).toBe("");
    expect(pageTime("not a date", NOW)).toBe("");
    expect(dayTitle(undefined, NOW)).toBe("");
    expect(withZone("", NOW)).toBe("");
  });

  it("uses plain spaces, so words can be searched and compared", () => {
    expect(pageTime(at(2026, 11, 27, 16, 40), NOW)).not.toMatch(/[\u202f\u00a0]/);
    expect(withZone(at(2026, 11, 27, 16, 40), NOW, "America/New_York")).not.toMatch(/[\u202f\u00a0]/);
  });

  it("keeps the day right when the clocks change", () => {
    // Sunday, November 1, 2026 has 25 hours in the United States.
    const monday = new Date(2026, 10, 2, 0, 30);
    expect(rowTime(new Date(2026, 10, 1, 0, 30).toISOString(), monday)).toBe("Sun");
    expect(rowTime(new Date(2026, 9, 27, 0, 30).toISOString(), monday)).toBe("Tue");
  });
});

describe("a day without a time, such as a due date", () => {
  it("never gets a clock time, nor a zone", () => {
    expect([rowTime, pageTime, withZone].map((said) => said("2026-12-28", NOW))).toEqual(["Today", "Today", "Today"]);
    expect([rowTime, pageTime, withZone].map((said) => said("2026-12-30", NOW))).toEqual(["Wed", "Wed", "Wed"]);
    expect([rowTime, pageTime, withZone].map((said) => said("2026-12-03", NOW))).toEqual(["Dec 3", "Dec 3", "Dec 3"]);
    expect(withZone("2026-12-30", NOW, "Asia/Tokyo")).toBe("Wed");
    expect(sinceTitle("2026-12-28", NOW)).toBe("Changed today");
    expect(sinceTitle("2026-12-25", NOW)).toBe("Changed since Friday");
  });

  it("is tomorrow until midnight, however late it is", () => {
    const late = new Date(2026, 11, 28, 23, 58);
    expect(rowTime("2026-12-29", late)).toBe("Tue");
    expect(dayTitle("2026-12-29", late)).toBe("Tuesday");
  });
});

describe("the days of a history", () => {
  it("says the day first within the week, then the date", () => {
    expect(dayHeading(at(2026, 11, 28, 8, 12), NOW)).toEqual({ name: "Today", rest: "Monday, December 28" });
    expect(dayHeading(at(2026, 11, 25, 18, 35), NOW)).toEqual({ name: "Friday", rest: "December 25" });
    expect(dayHeading(at(2026, 11, 3, 9, 0), NOW)).toEqual({ name: "December 3", rest: "Thursday" });
    expect(dayHeading(at(2025, 11, 3, 9, 0), NOW)).toEqual({ name: "December 3, 2025", rest: "Wednesday" });
    expect(dayHeading(null, NOW)).toEqual({ name: "", rest: "" });
  });

  it("is one line in a narrow list, a different one for every day", () => {
    expect(dayLine(at(2026, 11, 28, 0, 1), NOW)).toBe("Today");
    expect(dayLine(at(2026, 11, 25, 18, 35), NOW)).toBe("Friday, December 25");
    expect(dayLine(at(2026, 11, 18, 18, 35), NOW)).toBe("Friday, December 18");
    expect(dayLine(at(2025, 11, 18, 18, 35), NOW)).toBe("Thursday, December 18, 2025");
    expect(dayLine("no day", NOW)).toBe("");
  });

  it("has the time alone under its day, and with its day on top of one change", () => {
    expect(clockTime(at(2026, 11, 3, 9, 0))).toBe("9:00 AM");
    expect(clockTime("2026-12-03")).toBe("");
    expect(momentTitle(at(2026, 11, 28, 8, 12), NOW)).toBe("Today, 8:12 AM");
    expect(momentTitle(at(2026, 11, 25, 18, 35), NOW)).toBe("Friday, 6:35 PM");
    expect(momentTitle(at(2025, 11, 3, 9, 0), NOW)).toBe("December 3, 2025, 9:00 AM");
    expect(momentTitle(undefined, NOW)).toBe("");
  });
});

describe("a moment inside a sentence", () => {
  it("is the time today, the whole weekday within the week, then the date", () => {
    expect(atTime(at(2026, 11, 28, 8, 12), NOW)).toBe("at 8:12 AM");
    expect(atTime(at(2026, 11, 25, 18, 35), NOW)).toBe("on Friday at 6:35 PM");
    expect(atTime(at(2026, 11, 3, 9, 0), NOW)).toBe("on December 3 at 9:00 AM");
    expect(atTime(at(2025, 11, 3, 9, 0), NOW)).toBe("on December 3, 2025 at 9:00 AM");
  });

  it("has no clock time for a whole day, and says nothing about nothing", () => {
    expect(atTime("2026-12-28", NOW)).toBe("today");
    expect(atTime("2026-12-25", NOW)).toBe("on Friday");
    expect(atTime(null, NOW)).toBe("");
  });
});

describe("the name of a day", () => {
  it("is Today, the weekday within the week, then the date", () => {
    expect(dayTitle(at(2026, 11, 28, 23, 59), NOW)).toBe("Today");
    expect(dayTitle(at(2026, 11, 27, 9, 0), NOW)).toBe("Sunday");
    expect(dayTitle(at(2026, 11, 25, 0, 0), NOW)).toBe("Friday");
    expect(dayTitle(at(2026, 11, 21, 9, 0), NOW)).toBe("December 21");
    expect(dayTitle(at(2025, 11, 3, 9, 0), NOW)).toBe("December 3, 2025");
    expect(dayTitle(at(2026, 11, 30, 9, 0), NOW)).toBe("Wednesday");
  });

  it("takes a day without a time as that day here, in any zone", () => {
    expect(dayTitle("2026-12-28", NOW)).toBe("Today");
    expect(dayTitle("2026-12-29", NOW)).toBe("Tuesday");
    expect(dayTitle("2026-12-21", NOW)).toBe("December 21");
  });
});

describe("a list by day", () => {
  const chat = (name: string, time: string | null) => ({ name, time });
  const days = (items: { name: string; time: string | null }[], now = NOW) =>
    dayGroups(items, ({ time }) => time, now).map(({ title, items: each }) => [title, ...each.map(({ name }) => name)]);

  it("names today and the six days before it, and puts the rest under Earlier", () => {
    expect(
      days([
        chat("Slow customer list", at(2026, 11, 28, 8, 12)),
        chat("Weekly bug digest", at(2026, 11, 28, 0, 1)),
        chat("Invite emails bounce", at(2026, 11, 27, 23, 59)),
        chat("What we ship in January", at(2026, 11, 22, 9, 0)),
        chat("Exports lose notes", at(2026, 11, 21, 23, 59)),
        chat("Old plans", at(2025, 11, 27, 9, 0)),
      ]),
    ).toEqual([
      ["Today", "Slow customer list", "Weekly bug digest"],
      ["Sunday", "Invite emails bounce"],
      ["Tuesday", "What we ship in January"],
      ["Earlier", "Exports lose notes", "Old plans"],
    ]);
  });

  it("puts the days in order, and keeps the order inside one", () => {
    expect(days([chat("b", at(2026, 11, 3, 9, 0)), chat("a", at(2026, 11, 28, 7, 0)), chat("no time", null), chat("c", at(2026, 11, 28, 8, 0))])).toEqual([
      ["Today", "a", "c"],
      ["Earlier", "b", "no time"],
    ]);
    expect(days([])).toEqual([]);
  });

  it("gives a day ahead its date, so it isn't called like one of last week, or earlier", () => {
    expect(days([chat("tomorrow", at(2026, 11, 29, 9, 0)), chat("last week", at(2026, 11, 22, 9, 0))])).toEqual([
      ["December 29", "tomorrow"],
      ["Tuesday", "last week"],
    ]);
    expect(days([chat("next year", at(2027, 0, 8, 9, 0))])).toEqual([["January 8, 2027", "next year"]]);
  });
});

describe("a due date", () => {
  it("is Today, then the weekday and the date for six days, then the date", () => {
    expect(dueDay("2026-12-28", NOW)).toEqual({ text: "Today", tone: "today" });
    expect(dueDay("2026-12-29", NOW)).toEqual({ text: "Tue, Dec 29", tone: "plain" });
    expect(dueDay("2027-01-03", NOW)).toEqual({ text: "Sun, Jan 3", tone: "plain" });
    expect(dueDay("2027-01-04", NOW)).toEqual({ text: "Jan 4", tone: "plain" });
    expect(dueDay("2027-06-28", NOW)).toEqual({ text: "Jun 28", tone: "plain" });
  });

  it("says its year once it is more than six months away", () => {
    expect(dueDay("2027-06-29", NOW).text).toBe("Jun 29, 2027");
    expect(dueDay("2026-12-05", new Date(2026, 0, 5)).text).toBe("Dec 5, 2026");
  });

  it("counts the days once it is late", () => {
    expect(dueDay("2026-12-27", NOW)).toEqual({ text: "1 day late", tone: "late" });
    expect(dueDay("2026-12-25", NOW)).toEqual({ text: "3 days late", tone: "late" });
  });

  it("is a day, at every hour of it", () => {
    for (const hour of [0, 12, 23]) {
      const now = new Date(2026, 11, 28, hour, 58);
      expect([dueDay("2026-12-27", now).tone, dueDay("2026-12-28", now).tone, dueDay("2026-12-29", now).text]).toEqual(["late", "today", "Tue, Dec 29"]);
    }
  });

  it("says nothing without one", () => {
    for (const none of [null, undefined, "", "soon"]) expect(dueDay(none, NOW)).toEqual({ text: "", tone: "plain" });
  });
});

describe("what changed since", () => {
  it("names the day of the last visit", () => {
    expect(sinceTitle(at(2026, 11, 25, 18, 40), NOW)).toBe("Changed since Friday");
    expect(sinceTitle(at(2026, 11, 27, 18, 40), NOW)).toBe("Changed since Sunday");
    expect(sinceTitle(at(2026, 11, 28, 8, 5), NOW)).toBe("Changed since 8:05 AM");
    expect(sinceTitle(at(2026, 11, 21, 9, 0), NOW)).toBe("Changed since Dec 21");
    expect(sinceTitle(null, NOW)).toBe("Changed in the last 7 days");
  });
});

describe("how long an agent has been at work", () => {
  it("counts seconds, minutes, then hours", () => {
    const started = NOW.toISOString();
    const after = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);
    expect(runTime(started, after(38))).toBe("38s");
    expect(runTime(started, after(65))).toBe("1m 05s");
    expect(runTime(started, after(252))).toBe("4m 12s");
    expect(runTime(started, after(3600 + 4 * 60 + 9))).toBe("1h 04m");
  });

  it("never runs backwards, and has nothing to say without a start", () => {
    expect(runTime(NOW.toISOString(), new Date(NOW.getTime() - 5000))).toBe("0s");
    expect(runTime("", NOW)).toBe("");
  });
});

describe("a time that leaves the app", () => {
  // Monday, December 28, 2026, 9:00 AM in New York.
  const now = new Date("2026-12-28T14:00:00Z");

  it("says its zone the way people do", () => {
    expect(withZone("2026-12-28T13:41:00Z", now, "America/New_York")).toBe("8:41 AM Eastern");
    expect(withZone("2026-07-01T12:41:00Z", new Date("2026-07-01T14:00:00Z"), "America/New_York")).toBe("8:41 AM Eastern");
    expect(withZone("2026-12-28T13:41:00Z", now, "America/Los_Angeles")).toBe("5:41 AM Pacific");
    expect(withZone("2026-12-28T13:41:00Z", now, "Asia/Kolkata")).toBe("7:11 PM India Standard Time");
    expect(withZone("2026-12-28T13:41:00Z", now, "UTC")).toBe("1:41 PM UTC");
  });

  it("names the day in that zone, not in this one", () => {
    // Already Tuesday in Tokyo, still Monday in New York.
    expect(withZone("2026-12-28T15:30:00Z", now, "America/New_York")).toBe("10:30 AM Eastern");
    expect(withZone("2026-12-28T15:30:00Z", now, "Asia/Tokyo")).toBe("Tue 12:30 AM Japan Standard Time");
    expect(withZone("2026-12-27T21:40:00Z", now, "America/New_York")).toBe("Sun 4:40 PM Eastern");
    expect(withZone("2026-12-03T14:00:00Z", now, "America/New_York")).toBe("Dec 3, 9:00 AM Eastern");
    // Another year says so.
    expect(withZone("2027-01-10T14:00:00Z", now, "America/New_York")).toBe("Jan 10, 2027, 9:00 AM Eastern");
  });

  it("uses this computer's zone without one, and for one this browser doesn't know", () => {
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(withZone("2026-12-28T13:41:00Z", now)).toBe(withZone("2026-12-28T13:41:00Z", now, here));
    expect(withZone("2026-12-28T13:41:00Z", now, "Mars/Olympus_Mons")).toBe(withZone("2026-12-28T13:41:00Z", now, here));
    expect(zoneName("Mars/Olympus_Mons", now)).toBe(zoneName(here, now));
  });
});

describe("a time zone's name", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("goes with a clock time that has no day, such as a schedule's", () => {
    vi.useFakeTimers({ now: new Date("2026-12-28T14:00:00Z") });
    expect(["America/New_York", "America/Chicago", "America/Phoenix", "Europe/Paris", "UTC"].map((zone) => zoneName(zone))).toEqual([
      "Eastern",
      "Central",
      "Mountain Standard Time",
      "Central European Time",
      "UTC",
    ]);
  });
});
