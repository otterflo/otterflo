import { describe, expect, it } from "vitest";
import { filterCount, filterRoutines, filterWords, isRoutineFilter, NO_FILTER, toggleTrigger } from "../filter";
import type { Routine } from "../types";

const routine = (name: string, patch: object = {}) =>
  ({ name, owner: { userId: "u1", name: "Alex Morgan" }, triggers: [{ kind: "schedule" }], action: { kind: "chat" }, ...patch }) as unknown as Routine;

const names = (routines: readonly Routine[]) => routines.map((each) => each.name);

describe("the filter of routines", () => {
  const list = [
    routine("Morning brief"),
    routine("Changelog draft", { owner: { userId: "u2", name: "Dana Brooks" }, action: { kind: "task" } }),
    routine("New leads", { triggers: [{ kind: "webhook" }, { kind: "plugin" }] }),
    routine("Broken checks", { triggers: [{ kind: "github" }] }),
  ];

  it("goes by what starts them, what a run makes and whose they are, all at once", () => {
    expect(names(filterRoutines(list, NO_FILTER, "u1"))).toEqual(names(list));
    expect(names(filterRoutines(list, { ...NO_FILTER, action: "task" }, "u1"))).toEqual(["Changelog draft"]);
    expect(names(filterRoutines(list, { ...NO_FILTER, mine: true }, "u1"))).toEqual(["Morning brief", "New leads", "Broken checks"]);
    // Any one of its triggers counts.
    expect(names(filterRoutines(list, { ...NO_FILTER, triggers: ["plugin", "github"] }, "u1"))).toEqual(["New leads", "Broken checks"]);
    expect(filterRoutines(list, { triggers: ["github"], action: "task", mine: false }, "u1")).toEqual([]);
  });

  it("says what is on", () => {
    expect(filterWords(NO_FILTER)).toBe("");
    expect(filterWords({ ...NO_FILTER, mine: true })).toBe("Only mine");
    const some = toggleTrigger(toggleTrigger({ ...NO_FILTER, action: "task" }, "plugin"), "schedule");
    expect(filterWords(some)).toBe("Schedule, Email · Makes a task");
    expect(filterCount(some)).toBe(3);
    expect(toggleTrigger(some, "plugin").triggers).toEqual(["schedule"]);
  });

  it("forgets one it can't read", () => {
    expect(isRoutineFilter({ triggers: ["webhook"], action: null, mine: true })).toBe(true);
    expect(isRoutineFilter({ triggers: ["carrier pigeon"], action: null, mine: true })).toBe(false);
    expect(isRoutineFilter({ mine: true })).toBe(false);
    expect(isRoutineFilter(null)).toBe(false);
  });
});
