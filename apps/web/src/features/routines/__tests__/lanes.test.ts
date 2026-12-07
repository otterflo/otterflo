import { describe, expect, it } from "vitest";
import { createInput, draftFromRoutine, draftProblems, emptyDraft, updateInput, type RoutineDraft } from "../form";
import {
  copyGroupLine,
  deadlineText,
  homeFolderFor,
  keeperInput,
  keeperLine,
  LANE_TASK_TITLE,
  laneCounts,
  laneDraft,
  laneRows,
  lanesInput,
  lanesPatch,
  newLane,
  resultLabel,
  resultMark,
} from "../lanes";
import type { Firing, Routine, RoutineResult } from "../types";

const STUDIO = "team-studio";
const FERNWAY = "team-fernway";
const HEARTH = "team-hearth";
const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const JORDAN = { userId: "u-jordan", name: "Jordan Carter" };

const routine: Routine = {
  id: "r1",
  workspaceId: "ws",
  name: "Monday client report",
  description: "",
  folder: { teamId: STUDIO, projectId: null, name: "Studio", path: "/Studio" },
  owner: ALEX,
  agent: { id: "otterflo", name: "Otterflo", model: { provider: "anthropic", id: "claude-sonnet-5-5" } },
  mode: "ask_before_changes",
  budget: { maxCostCents: 200, maxMinutes: null },
  instruction: "Write this week's report for {{lane}}.",
  action: { kind: "task", title: LANE_TASK_TITLE, description: "", status: "todo" },
  triggers: [{ id: "s1", kind: "schedule", cron: "0 9 * * 1", timeZone: "Europe/London", nextAt: null }],
  limits: { maxLanesAtOnce: 3, maxRunsPerDay: 24 },
  lanes: [
    { id: "ln_F", name: "Fernway", folder: { teamId: FERNWAY, projectId: null, name: "Fernway", path: "/Fernway" }, keeper: JORDAN, inputs: [{ name: "Project", value: "Spring launch" }] },
    { id: "ln_H", name: "Hearth", folder: { teamId: HEARTH, projectId: null, name: "Hearth", path: "/Hearth" }, keeper: null, inputs: [] },
  ],
  keeper: { ...SAM, backup: ALEX, deadline: { time: "11:30", day: null, timeZone: "Europe/London" } },
  combinedInto: null,
  state: "active",
  pausedReason: null,
  pausedAt: null,
  pausedBy: null,
  runsToday: 0,
  nextRunAt: null,
  lastFiring: null,
  canEdit: true,
  canManage: true,
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
};

const result = (overrides: Partial<RoutineResult> = {}): RoutineResult => ({
  id: "res",
  firingId: "f1",
  lane: { id: "ln_F", name: "Fernway" },
  folder: { teamId: FERNWAY, name: "Fernway", path: "/Fernway" },
  state: "review",
  late: false,
  reason: null,
  error: null,
  run: { id: "run1", status: "finished" },
  taskId: "FER-12",
  keeper: JORDAN,
  holder: JORDAN,
  handedOver: null,
  dueAt: null,
  review: { files: 1, kept: 0, rewound: 0, handledAt: null },
  createdAt: "2026-12-07T09:00:00.000Z",
  ...overrides,
});

describe("lanes in the form", () => {
  it("reads a saved routine's lanes and keeper, and sends nothing back when nothing changed", () => {
    const draft = draftFromRoutine(routine);
    expect(draft.lanes.map((lane) => [lane.id, lane.name, lane.teamId, lane.keeperId])).toEqual([
      ["ln_F", "Fernway", FERNWAY, JORDAN.userId],
      ["ln_H", "Hearth", HEARTH, null],
    ]);
    expect(draft.keeper).toEqual({ userId: SAM.userId, backupId: ALEX.userId, time: "11:30", day: null, timeZone: "Europe/London" });
    expect(draft.maxLanesAtOnce).toBe(3);
    expect(updateInput(draft, routine)).toEqual({});
  });

  it("sends the lanes, the keeper and lanes at once when they change", () => {
    const draft = draftFromRoutine(routine);
    const changed: RoutineDraft = {
      ...draft,
      lanes: [draft.lanes[0]!, { ...newLane({ id: "team-copper", name: "Coppervale" }), inputs: [{ key: "i", name: "Contact", value: "Casey" }] }],
      keeper: { ...draft.keeper, time: "17:00", day: "monday" },
      maxLanesAtOnce: 1,
    };
    expect(updateInput(changed, routine)).toEqual({
      limits: { maxLanesAtOnce: 1 },
      lanes: [
        { id: "ln_F", name: "Fernway", folder: { teamId: FERNWAY }, keeperId: JORDAN.userId, inputs: [{ name: "Project", value: "Spring launch" }] },
        { name: "Coppervale", folder: { teamId: "team-copper" }, keeperId: null, inputs: [{ name: "Contact", value: "Casey" }] },
      ],
      keeper: { userId: SAM.userId, backupUserId: ALEX.userId, deadline: { time: "17:00", day: "monday", timeZone: "Europe/London" } },
    });
    // Taking the keeper away sends null.
    expect(updateInput({ ...draft, keeper: { ...draft.keeper, userId: null } }, routine)).toEqual({ keeper: null });
  });

  it("makes the first lane turn a chat routine into one that makes a task in each lane, with a run a day for each", () => {
    const draft = { ...emptyDraft({ teamId: STUDIO, timeZone: "UTC" }), maxRunsPerDay: 1 };
    const lanes = [newLane({ id: FERNWAY, name: "Fernway" }), newLane({ id: HEARTH, name: "Hearth" })];
    expect(lanesPatch(draft, lanes)).toEqual({ lanes, action: "task", taskTitle: LANE_TASK_TITLE, maxRunsPerDay: 2 });
    // A title the person wrote stays.
    expect(lanesPatch({ ...draft, taskTitle: "Report {{date}}" }, lanes)).toMatchObject({ action: "task" });
    expect(lanesPatch({ ...draft, taskTitle: "Report {{date}}" }, lanes)).not.toHaveProperty("taskTitle");
  });

  it("says why lanes and a keeper can't be saved yet", () => {
    const base: RoutineDraft = { ...emptyDraft({ teamId: STUDIO, timeZone: "UTC" }), name: "Report", instruction: "Write it.", action: "task", taskTitle: LANE_TASK_TITLE };
    const fernway = newLane({ id: FERNWAY, name: "Fernway" });
    const messages = (draft: RoutineDraft) => draftProblems(draft).map((problem) => problem.message);
    expect(messages({ ...base, lanes: [fernway] })).toEqual([]);
    expect(messages({ ...base, lanes: [fernway, { ...newLane({ id: FERNWAY, name: "Again" }) }] })).toContain("Two lanes can't share a folder.");
    expect(messages({ ...base, lanes: [fernway, newLane({ id: HEARTH, name: "fernway" })] })).toContain("Two lanes are called fernway.");
    expect(messages({ ...base, action: "chat", lanes: [fernway] })).toContain("A routine with lanes makes a task in each lane's folder. Pick a task under Each run.");
    expect(messages({ ...base, lanes: [{ ...fernway, teamId: null }] })).toContain("Pick the lane's folder.");
    expect(messages({ ...base, keeper: { ...base.keeper, userId: SAM.userId, backupId: SAM.userId } })).toContain("The backup is someone other than the keeper.");
    expect(messages({ ...base, action: "chat", keeper: { ...base.keeper, userId: SAM.userId } })).toContain("A keeper reviews the tasks a routine makes. Pick a task under Each run.");
    const owned = draftProblems({ ...base, lanes: [{ ...fernway, name: "" }] });
    expect(owned.find((problem) => problem.laneKey === fernway.key)?.message).toBe("Give the lane a name.");
  });

  it("creates a routine with its lanes and keeper", () => {
    const draft: RoutineDraft = {
      ...emptyDraft({ teamId: STUDIO, timeZone: "UTC" }),
      name: "Monday client report",
      instruction: "Write it.",
      lanes: [newLane({ id: FERNWAY, name: "Fernway" })],
      keeper: { userId: SAM.userId, backupId: null, time: "", day: null, timeZone: "UTC" },
      action: "task",
      taskTitle: LANE_TASK_TITLE,
    };
    expect(createInput(draft)).toMatchObject({
      limits: { maxRunsPerDay: 24, maxLanesAtOnce: 3 },
      lanes: [{ name: "Fernway", folder: { teamId: FERNWAY }, keeperId: null, inputs: [] }],
      keeper: { userId: SAM.userId, backupUserId: null, deadline: null },
    });
    // Without lanes or a keeper, neither is sent.
    const plain = createInput({ ...draft, lanes: [], keeper: { ...draft.keeper, userId: null } });
    expect(plain).not.toHaveProperty("lanes");
    expect(plain).not.toHaveProperty("keeper");
    expect(plain.limits).toEqual({ maxRunsPerDay: 24 });
  });

  it("leaves out inputs left empty, and keeps a saved lane's id", () => {
    const lane = { ...laneDraft(routine.lanes[0]!), inputs: [{ key: "a", name: "Project", value: " Spring launch " }, { key: "b", name: "", value: "" }] };
    expect(lanesInput([lane])).toEqual([{ id: "ln_F", name: "Fernway", folder: { teamId: FERNWAY }, keeperId: JORDAN.userId, inputs: [{ name: "Project", value: "Spring launch" }] }]);
    expect(keeperInput({ userId: null, backupId: SAM.userId, time: "11:30", day: null, timeZone: "UTC" })).toBeNull();
  });
});

describe("results on the routine's page", () => {
  it("marks each result: an agent working, waiting for its keeper, late, kept, rewound, failed or skipped", () => {
    expect(resultMark(result({ state: "running", review: null }))).toBe("running");
    expect(resultMark(result())).toBe("waiting");
    expect(resultMark(result({ late: true }))).toBe("late");
    expect(resultMark(result({ state: "done", review: { files: 2, kept: 2, rewound: 0, handledAt: "x" } }))).toBe("kept");
    expect(resultMark(result({ state: "done", review: { files: 2, kept: 0, rewound: 2, handledAt: "x" } }))).toBe("rewound");
    expect(resultMark(result({ state: "done", review: { files: 0, kept: null, rewound: null, handledAt: "x" } }))).toBe("kept");
    expect(resultMark(result({ state: "failed" }))).toBe("failed");
    expect(resultMark(result({ state: "skipped" }))).toBe("skipped");
    expect(resultMark(result({ state: "queued", run: null }))).toBe("queued");
  });

  it("says who has it and by when", () => {
    expect(resultLabel(result(), ALEX.userId)).toBe("Waiting for Jordan");
    expect(resultLabel(result(), JORDAN.userId)).toBe("Waiting for you");
    expect(resultLabel(result({ dueAt: "2026-12-07T11:30:00.000Z" }), ALEX.userId)).toMatch(/^Waiting for Jordan · by \d{2}:\d{2}$/);
    expect(resultLabel(result({ late: true, holder: SAM }), ALEX.userId)).toBe("Late · with Sam");
    expect(resultLabel(result({ state: "done", review: { files: 1, kept: 1, rewound: 0, handledAt: "x" } }), ALEX.userId)).toBe("Kept by Jordan");
    expect(resultLabel(result({ state: "done", late: true, review: { files: 1, kept: 1, rewound: 0, handledAt: "x" } }), ALEX.userId)).toBe("Kept by Jordan · late");
    expect(resultLabel(result({ state: "skipped", reason: "still_running", run: null }), ALEX.userId)).toBe("Skipped · still running");
    expect(resultLabel(result({ state: "failed", run: null, error: "The agent is off." }), ALEX.userId)).toBe("Failed to start · The agent is off.");
  });

  it("puts each lane's results in its row, newest first, and counts a firing's lanes", () => {
    const firings = [
      { results: [result({ id: "f2-f", state: "running", review: null }), result({ id: "f2-h", lane: { id: "ln_H", name: "Hearth" }, state: "queued", run: null })] },
      { results: [result({ id: "f1-f", state: "done" }), result({ id: "f1-h", lane: { id: "ln_H", name: "Hearth" }, late: true })] },
      { results: null },
    ] as Array<Pick<Firing, "results">>;
    const rows = laneRows(routine.lanes, firings);
    expect(rows.map((row) => [row.lane.name, row.last?.id, row.recent.map((entry) => entry.id)])).toEqual([
      ["Fernway", "f2-f", ["f2-f", "f1-f"]],
      ["Hearth", "f2-h", ["f2-h", "f1-h"]],
    ]);
    expect(laneCounts(firings[1]!.results!)).toBe("1 done · 1 late");
    expect(laneCounts([result({ state: "running" }), result({ state: "queued" }), result(), result({ state: "failed" })])).toBe("2 running · 1 waiting · 1 failed");
  });

  it("says who keeps it, by when, and the backup", () => {
    expect(keeperLine(routine.keeper, ALEX.userId)).toBe("Sam keeps it by 11:30, else you");
    expect(keeperLine(routine.keeper, SAM.userId)).toBe("You keep it by 11:30, else Alex");
    expect(keeperLine({ ...SAM, backup: null, deadline: null }, ALEX.userId)).toBe("Sam keeps it");
    expect(keeperLine(null, ALEX.userId)).toBeNull();
    expect(deadlineText({ time: "17:00", day: "monday", timeZone: "UTC" })).toBe("by Monday 17:00");
  });
});

describe("combining copies", () => {
  const group = {
    name: "Monday client report",
    routineIds: ["a", "b", "c"],
    lanes: [
      { routineId: "a", name: "Fernway", folder: { teamId: FERNWAY, projectId: null, name: "Fernway", path: "/Fernway" } },
      { routineId: "b", name: "Hearth", folder: { teamId: HEARTH, projectId: null, name: "Hearth", path: "/Hearth" } },
    ],
    instruction: "x",
  };

  it("offers a home that isn't one of the lanes, General last", () => {
    const teams = [
      { id: "general", isGeneral: true },
      { id: FERNWAY, isGeneral: false },
      { id: STUDIO, isGeneral: false },
    ];
    expect(homeFolderFor(group, teams)?.id).toBe(STUDIO);
    expect(homeFolderFor(group, [teams[0]!, teams[1]!])?.id).toBe("general");
    expect(copyGroupLine(group)).toBe("3 routines differ only by their folder");
  });
});
