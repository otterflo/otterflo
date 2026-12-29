import { describe, expect, it } from "vitest";
import { inDueOrder, isDoneThisWeek, isDueThisWeek, weekEnd, weekStart } from "../due-week";
import type { TaskSummary } from "../types";

const at = (year: number, month: number, day: number, hour = 9, minute = 0) => new Date(year, month - 1, day, hour, minute);
/** Monday, December 28, 2026. */
const MONDAY = at(2026, 12, 28);

const task = (id: string, due: string | null, status: TaskSummary["status"] = "todo", extra: Partial<TaskSummary> = {}) =>
  ({ id, title: id, due, status, rank: "a0", assignee: null, running: null, lastRun: null, path: `/${id}.md`, ...extra }) as unknown as TaskSummary;

describe("the week", () => {
  it("runs from Monday to Sunday, and Sunday is its last day", () => {
    expect([weekStart(MONDAY), weekEnd(MONDAY)]).toEqual(["2026-12-28", "2027-01-03"]);
    expect([weekStart(at(2026, 12, 27)), weekEnd(at(2026, 12, 27))]).toEqual(["2026-12-21", "2026-12-27"]);
    expect([weekStart(at(2026, 12, 23)), weekEnd(at(2026, 12, 23))]).toEqual(["2026-12-21", "2026-12-27"]);
  });

  it("goes by the person's own clock, until midnight", () => {
    // 11 PM on a Sunday in New York is Monday in London. It is still this week for whoever sits there.
    expect(weekEnd(at(2026, 12, 27, 23, 59))).toBe("2026-12-27");
    expect(weekEnd(at(2026, 12, 28, 0, 0))).toBe("2027-01-03");
  });

  it("keeps its days when the clocks change", () => {
    // Sunday, November 1, 2026 has 25 hours in the United States, and Sunday, March 14, 2027 has 23.
    for (const hour of [0, 1, 2, 23]) {
      expect(weekEnd(at(2026, 10, 26, hour))).toBe("2026-11-01");
      expect(weekEnd(at(2026, 11, 1, hour))).toBe("2026-11-01");
      expect(weekStart(at(2027, 3, 14, hour))).toBe("2027-03-08");
      expect(weekEnd(at(2027, 3, 8, hour))).toBe("2027-03-14");
    }
  });

  it("goes over the end of a year and of a month", () => {
    expect(weekEnd(at(2026, 12, 31))).toBe("2027-01-03");
    expect(weekStart(at(2027, 1, 1))).toBe("2026-12-28");
    expect(weekEnd(at(2028, 2, 28))).toBe("2028-03-05");
  });
});

describe("what is due this week", () => {
  it("is open work due by Sunday, with what is late already", () => {
    expect(isDueThisWeek(task("a", "2026-12-28"), MONDAY)).toBe(true);
    expect(isDueThisWeek(task("a", "2027-01-03"), MONDAY)).toBe(true);
    expect(isDueThisWeek(task("a", "2026-11-02"), MONDAY)).toBe(true);
    expect(isDueThisWeek(task("a", "2027-01-04"), MONDAY)).toBe(false);
    expect(isDueThisWeek(task("a", null), MONDAY)).toBe(false);
    for (const status of ["backlog", "todo", "in_progress", "in_review"] as const) expect(isDueThisWeek(task("a", "2026-12-28", status), MONDAY)).toBe(true);
    for (const status of ["done", "canceled", null] as const) expect(isDueThisWeek(task("a", "2026-12-28", status), MONDAY)).toBe(false);
  });

  it("counts what is done only with a date in this week", () => {
    expect(isDoneThisWeek(task("a", "2026-12-28", "done"), MONDAY)).toBe(true);
    expect(isDoneThisWeek(task("a", "2026-12-27", "done"), MONDAY)).toBe(false);
    expect(isDoneThisWeek(task("a", "2027-01-04", "done"), MONDAY)).toBe(false);
    expect(isDoneThisWeek(task("a", null, "done"), MONDAY)).toBe(false);
    expect(isDoneThisWeek(task("a", "2026-12-28", "in_review"), MONDAY)).toBe(false);
  });
});

describe("the order to do them in", () => {
  it("is by day, then what waits for the reader, then the board's own order", () => {
    const tasks = [
      task("late", "2026-12-20", "in_progress"),
      task("second", "2026-12-29", "todo", { rank: "a5" }),
      task("first", "2026-12-29", "todo", { rank: "a1" }),
      task("asks", "2026-12-29", "todo", { rank: "a9" }),
      task("today", "2026-12-28", "todo"),
      task("none", null, "todo"),
    ];
    const reader = { me: "u_alex", asks: new Map([["asks", { title: "Send it" }]]) };
    expect(inDueOrder(tasks, reader).map((each) => each.id)).toEqual(["late", "today", "asks", "first", "second", "none"]);
  });
});
