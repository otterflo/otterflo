import { describe, expect, it } from "vitest";
import { isMineToCheck, laneRows, lanesWords, readResults, resultWords } from "../results";
import type { Firing, Routine, RoutineLane, RoutineResult } from "../types";

const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const DANA = { userId: "u-dana", name: "Dana Brooks" };

const NOW = new Date(2026, 11, 28, 10, 0);
const today = (hour: number, minute = 0) => new Date(2026, 11, 28, hour, minute).toISOString();

const lane = (id: string, keeper: RoutineLane["keeper"] = null): RoutineLane => ({ id, name: id, folder: { teamId: `team-${id}`, projectId: null, name: id, path: `/${id}` }, keeper, inputs: [] });
const routine = (part: Partial<Routine> = {}): Pick<Routine, "lanes" | "keeper" | "owner"> => ({ lanes: [lane("Development"), lane("Sales")], keeper: null, owner: ALEX, ...part });
const checked = routine({ keeper: { ...SAM, backup: DANA, deadline: { time: "11:30", day: null, timeZone: "UTC" } } });

/** A run that is over, in the hands of whoever the routine works for: what the server says when nobody was named. */
const result = (part: Partial<RoutineResult> = {}): RoutineResult => ({
  id: "res",
  firingId: "f",
  lane: { id: "Development", name: "Development" },
  folder: { teamId: "team-Development", name: "Development", path: "/Development" },
  state: "review",
  late: false,
  reason: null,
  error: null,
  run: { id: "run", status: "finished" },
  taskId: "DEV-12",
  keeper: ALEX,
  holder: ALEX,
  handedOver: null,
  dueAt: null,
  review: { files: 1, kept: 0, rewound: 0, handledAt: null },
  createdAt: today(8),
  ...part,
});
const forSam = (part: Partial<RoutineResult> = {}) => result({ keeper: SAM, holder: SAM, ...part });

const words = (part: RoutineResult, reader = ALEX.userId, of: Pick<Routine, "owner" | "keeper"> = checked) => {
  const { text, more, tone } = resultWords(part, of, reader, NOW);
  return [more ? `${text}, ${more}` : text, tone];
};

describe("what nobody was named to check", () => {
  const read = (one: RoutineResult, of = routine(), takenOverAt: string | null = null) => readResults([{ results: [one] }], of, takenOverAt)[0]!.results![0]!;

  it("is done when its run is, though the server keeps it for the owner", () => {
    expect(read(result())).toMatchObject({ state: "done", holder: null });
    expect(words(read(result()))).toEqual(["Done", "quiet"]);
    // Also when they said so once: nobody had to.
    expect(words(read(result({ state: "done" })))).toEqual(["Done", "quiet"]);
  });

  it("waits with a checker for the routine, for its lane, or for a routine without lanes", () => {
    expect(read(result(), checked).state).toBe("review");
    expect(read(result(), routine({ lanes: [lane("Development", ALEX)] })).state).toBe("review");
    expect(read(result(), routine({ lanes: [lane("Development"), lane("Sales", SAM)] })).state).toBe("done");
    expect(read(result({ lane: null })).state).toBe("review");
  });

  it("goes on waiting for the one who was named when it was made", () => {
    expect(read(forSam()).state).toBe("review");
    expect(read(result({ dueAt: today(11, 30) })).state).toBe("review");
  });

  it("isn't left to the one it worked for before somebody took it over", () => {
    expect(read(forSam(), routine(), today(9)).state).toBe("done");
    expect(read(forSam({ createdAt: today(9, 30) }), routine(), today(9)).state).toBe("review");
    expect(read(forSam(), checked, today(9)).state).toBe("review");
  });

  it("still goes while its run waits for its subagents, whatever the server calls that", () => {
    expect(words(read(result({ state: "failed", run: { id: "run", status: "waiting_helpers" } })))).toEqual(["Waiting for its subagents", "quiet"]);
    expect(read(result({ state: "failed", run: { id: "run", status: "failed" } })).state).toBe("failed");
  });

  it("leaves starts without results as they are", () => {
    const start = { results: null };
    expect(readResults([start], routine())[0]).toBe(start);
  });
});

describe("a result in words", () => {
  it("says who it waits for and until when, in amber only for them", () => {
    expect(words(forSam({ dueAt: today(11, 30) }))).toEqual(["Waiting for Sam, by 11:30 AM, then Dana", "quiet"]);
    expect(words(forSam({ dueAt: today(11, 30) }), SAM.userId)).toEqual(["Waiting for you, by 11:30 AM, then Dana", "waiting"]);
    expect(words(forSam({ dueAt: today(11, 30) }), DANA.userId)).toEqual(["Waiting for Sam, by 11:30 AM, then you", "quiet"]);
    // It is with the one who steps in already.
    expect(words(forSam({ holder: DANA, dueAt: today(11, 30) }), DANA.userId)).toEqual(["Waiting for you, by 11:30 AM", "waiting"]);
    expect(words(forSam(), ALEX.userId)).toEqual(["Waiting for Sam", "quiet"]);
  });

  it("says in red that it is late, and who had it before", () => {
    const late = { late: true, dueAt: today(9, 30) };
    expect(words(forSam(late))).toEqual(["Late, waiting for Sam, due 9:30 AM", "failed"]);
    expect(words(forSam({ ...late, holder: DANA, handedOver: { at: today(9, 31), why: "late" } }), DANA.userId)).toEqual(["Late, waiting for you, Sam had until 9:30 AM", "failed"]);
    expect(words(forSam({ ...late, holder: DANA, handedOver: { at: today(9, 31), why: "late" } }), SAM.userId)).toEqual(["Late, waiting for Dana, you had until 9:30 AM", "failed"]);
    expect(words(forSam({ ...late, state: "running", run: { id: "run", status: "running" } }))).toEqual(["Late, working", "failed"]);
    expect(words(forSam({ ...late, state: "queued", run: null }))).toEqual(["Late, waits for its turn", "failed"]);
  });

  it("says who checked it, and never that something was kept or rewound", () => {
    const over = { state: "done", review: { files: 2, kept: 0, rewound: 2, handledAt: today(9) } } as const;
    expect(words(forSam(over))).toEqual(["Checked by Sam", "quiet"]);
    expect(words(forSam(over), SAM.userId)).toEqual(["Checked by you", "quiet"]);
    expect(words(forSam({ ...over, late: true }))).toEqual(["Checked by Sam, late", "quiet"]);
    expect(words(forSam({ ...over, holder: { userId: "gone", name: "Former member" } }))).toEqual(["Checked by a former member", "quiet"]);
  });

  it("says what its run does, and for whom it waits when it asks something", () => {
    const going = (status: string) => result({ state: "running", run: { id: "run", status } });
    expect(resultWords(going("running"), checked, ALEX.userId, NOW)).toMatchObject({ mark: "working", text: "Working" });
    expect(resultWords(going("waiting_approval"), checked, ALEX.userId, NOW)).toMatchObject({ mark: "working", text: "Waiting for you", tone: "waiting" });
    expect(resultWords(going("waiting_approval"), checked, SAM.userId, NOW)).toMatchObject({ mark: "still", text: "Waiting for Alex", tone: "quiet" });
    expect(resultWords(result({ state: "queued", run: null }), checked, ALEX.userId, NOW)).toMatchObject({ mark: "still", text: "Waits for its turn" });
  });

  it("says what went wrong", () => {
    expect(words(result({ state: "failed" }))).toEqual(["Failed", "failed"]);
    expect(words(result({ state: "failed", run: { id: "run", status: "stopped" } }))).toEqual(["Stopped", "quiet"]);
    expect(words(result({ state: "failed", run: null, error: "The agent is off." }))).toEqual(["Couldn't start: The agent is off.", "failed"]);
    expect(words(result({ state: "failed", run: null }))).toEqual(["Couldn't start", "failed"]);
    expect(words(result({ state: "skipped", reason: "still_running", error: "Development's run from an earlier firing is still going." }))).toEqual(["Skipped, its last run was still going", "quiet"]);
    expect(words(result({ state: "skipped", reason: "lost_access", error: "Sales's folder is gone." }))).toEqual(["Skipped. Sales's folder is gone.", "quiet"]);
  });

  it("is only for its checker to check, once its run is over", () => {
    expect(isMineToCheck(forSam(), SAM.userId)).toBe(true);
    expect(isMineToCheck(forSam(), ALEX.userId)).toBe(false);
    expect(isMineToCheck(forSam({ state: "running" }), SAM.userId)).toBe(false);
    expect(isMineToCheck(forSam({ state: "done" }), SAM.userId)).toBe(false);
  });
});

describe("a start in all its lanes", () => {
  const count = (results: RoutineResult[], reader = ALEX.userId) => lanesWords(results, checked, reader, NOW);
  const done = forSam({ state: "done" });

  it("counts them, with what to look at first, each in its own tone", () => {
    expect(count([done, forSam(), done, result({ state: "failed" }), forSam({ late: true })])).toEqual([
      { text: "1 failed", tone: "failed" },
      { text: "1 late", tone: "failed" },
      { text: "1 waiting for Sam", tone: "quiet" },
      { text: "2 done", tone: "quiet" },
    ]);
    expect(count([done, forSam(), done], SAM.userId)).toEqual([
      { text: "1 waiting for you", tone: "waiting" },
      { text: "2 done", tone: "quiet" },
    ]);
    expect(count([done, forSam({ holder: DANA }), forSam()]).map(({ text }) => text)).toEqual(["1 waiting for Dana", "1 waiting for Sam", "1 done"]);
    expect(count([result({ state: "running" }), result({ state: "queued", run: null }), result({ state: "skipped" }), result({ state: "failed", run: { id: "run", status: "stopped" } })]).map(({ text }) => text)).toEqual(["2 still going", "1 stopped", "1 skipped"]);
  });

  it("says what a single one did", () => {
    expect(count([done])).toEqual([{ text: "Checked by Sam", tone: "quiet" }]);
  });
});

describe("the lanes on the routine's page", () => {
  it("have each their own results, the newest first", () => {
    const sales = { id: "Sales", name: "Sales" };
    const starts: Array<Pick<Firing, "results">> = [{ results: [result({ id: "d2" }), result({ id: "s2", lane: sales })] }, { results: null }, { results: [result({ id: "d1" }), result({ id: "s1", lane: sales })] }];
    const rows = laneRows([...routine().lanes, lane("Support")], starts);
    expect(rows.map((row) => [row.lane.name, row.last?.id ?? null, row.recent.map(({ id }) => id)])).toEqual([
      ["Development", "d2", ["d2", "d1"]],
      ["Sales", "s2", ["s2", "s1"]],
      ["Support", null, []],
    ]);
  });

  it("show the last eight at most", () => {
    const starts = Array.from({ length: 12 }, (_, index) => ({ results: [result({ id: String(index) })] }));
    expect(laneRows([lane("Development")], starts)[0]!.recent).toHaveLength(8);
  });
});
