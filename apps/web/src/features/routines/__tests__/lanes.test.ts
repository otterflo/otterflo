import { describe, expect, it } from "vitest";
import { createInput, draftFromRoutine, draftProblems, emptyDraft, updateInput, type RoutineDraft } from "../form";
import {
  checkerHint,
  checkerLine,
  copyGroupLine,
  deadlineText,
  homeFolderFor,
  keeperInput,
  LANE_TASK_TITLE,
  laneDraft,
  lanesInput,
  lanesPatch,
  newLane,
} from "../lanes";
import type { Routine } from "../types";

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
    expect(messages({ ...base, keeper: { ...base.keeper, userId: SAM.userId, backupId: SAM.userId } })).toContain("Somebody else steps in, not the same person.");
    expect(messages({ ...base, action: "chat", keeper: { ...base.keeper, userId: SAM.userId } })).toContain("Only the tasks a routine makes can be checked. Pick a task under Each run.");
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

describe("who checks what a routine makes", () => {
  it("is said with the time, and who does it otherwise", () => {
    expect(checkerLine(routine.keeper, ALEX.userId)).toBe("Sam checks it by 11:30 AM, else you");
    expect(checkerLine(routine.keeper, SAM.userId)).toBe("You check it by 11:30 AM, else Alex");
    expect(checkerLine({ ...SAM, backup: null, deadline: null }, ALEX.userId)).toBe("Sam checks it");
    expect(checkerLine({ userId: "gone", name: "Former member", backup: null, deadline: null }, ALEX.userId)).toBe("A former member checks it");
    expect(checkerLine(null, ALEX.userId)).toBeNull();
    expect(deadlineText({ time: "17:00", day: "monday" })).toBe("by Monday 5:00 PM");
  });

  it("says what waits in whose Inbox, and that nothing does while nobody is named", () => {
    const nobody = { userId: null, backupId: null, time: "" };
    const from = { lanes: [], readerId: ALEX.userId, backupName: "Sam Taylor" };
    expect(checkerHint(nobody, from)).toMatch(/^Then nothing waits for anybody\./);
    expect(checkerHint(nobody, { ...from, lanes: [{ keeperId: null }, { keeperId: SAM.userId }] })).toBe("Only a lane that has somebody of its own waits in their Inbox. The others wait for nobody.");
    expect(checkerHint({ ...nobody, userId: ALEX.userId }, from)).toBe("When the work is done, each task waits in your Inbox until you say it looks good.");
    expect(checkerHint({ userId: ALEX.userId, backupId: SAM.userId, time: "17:00" }, { ...from, lanes: [{ keeperId: null }] })).toBe(
      "When the work is done, each lane’s task waits in your Inbox until you say it looks good. Sam gets it if you can’t open its folder, or haven’t checked it by then.",
    );
    expect(checkerHint({ userId: SAM.userId, backupId: null, time: "17:00" }, from)).toMatch(/in their Inbox until they say it looks good\. After that time it is late\.$/);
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
