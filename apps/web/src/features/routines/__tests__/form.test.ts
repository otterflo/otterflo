import { describe, expect, it } from "vitest";
import {
  createInput,
  dailyCap,
  draftFromRoutine,
  draftFromTemplate,
  draftProblems,
  emptyDraft,
  overRoleCap,
  perRunCents,
  rebased,
  runsADay,
  updateInput,
  type RoutineDraft,
} from "../form";
import { newTrigger, type ScheduleTriggerDraft } from "../triggers";
import type { Routine } from "../types";

const TEAM = "11111111-1111-4111-8111-111111111111";

const routine: Routine = {
  id: "22222222-2222-4222-8222-222222222222",
  workspaceId: "ws",
  name: "Morning brief",
  description: "",
  folder: { teamId: TEAM, projectId: null, name: "Development", path: "/Development" },
  owner: { userId: "u1", name: "Alex Morgan" },
  agent: { id: "claude-code", name: "Claude Code", model: { provider: "anthropic", id: "claude-haiku-5-5" } },
  mode: "ask_before_changes",
  budget: { maxCostCents: 200, maxMinutes: null },
  instruction: "Summarize yesterday.",
  action: { kind: "chat", chatId: "c1" },
  triggers: [
    { id: "s1", kind: "schedule", cron: "0 8 * * 1-5", timeZone: "Europe/London", nextAt: "2026-11-24T08:00:00.000Z" },
    { id: "w1", kind: "webhook", hookId: "ofh_1", url: "http://api.otterflo.localhost:4300/v1/hooks/ofh_1" },
  ],
  limits: { maxLanesAtOnce: 3, maxRunsPerDay: 24 },
  lanes: [],
  keeper: null,
  combinedInto: null,
  state: "active",
  pausedReason: null,
  pausedAt: null,
  pausedBy: null,
  runsToday: 3,
  nextRunAt: "2026-11-24T08:00:00.000Z",
  lastFiring: null,
  canEdit: true,
  canManage: true,
  createdAt: "2026-11-02T09:00:00.000Z",
  updatedAt: "2026-11-02T09:00:00.000Z",
};

const filled = (patch: Partial<RoutineDraft> = {}): RoutineDraft => ({
  ...emptyDraft({ teamId: TEAM, timeZone: "Europe/London" }),
  name: "  Weekly report ",
  instruction: "Summarize the week.",
  ...patch,
});

describe("the form", () => {
  it("starts with a schedule in the reader's zone, posting in its chat", () => {
    const draft = emptyDraft({ teamId: TEAM, timeZone: "Europe/London" });
    expect(draft).toMatchObject({ action: "chat", mode: "auto", maxRunsPerDay: 24, budget: "" });
    expect(draft.triggers).toHaveLength(1);
    expect(draft.triggers[0]).toMatchObject({ kind: "schedule", schedule: { timeZone: "Europe/London", repeat: "weekdays" } });
  });

  it("says what's missing", () => {
    const problems = draftProblems(emptyDraft()).map((problem) => problem.field);
    expect(problems).toEqual(["name", "folder", "instruction"]);
    expect(draftProblems(filled())).toEqual([]);
    expect(draftProblems(filled({ budget: "two" })).map((problem) => problem.message)).toEqual(["Enter an amount, such as 2.00."]);
    expect(draftProblems(filled({ maxRunsPerDay: 289 })).map((problem) => problem.field)).toEqual(["maxRunsPerDay"]);
    expect(draftProblems(filled({ action: "task", taskTitle: " " })).map((problem) => problem.field)).toEqual(["taskTitle"]);
    expect(draftProblems(filled({ triggers: [] })).map((problem) => problem.field)).toEqual(["triggers"]);
    expect(draftProblems(filled({ name: "a\nb" })).map((problem) => problem.message)).toEqual(["A name is one line."]);
  });

  it("creates with what was filled in", () => {
    const input = createInput(filled({ agentId: "claude-code", modelKey: "anthropic/claude-haiku-5-5", budget: "2", maxRunsPerDay: 12 }));
    expect(input).toEqual({
      name: "Weekly report",
      folder: { teamId: TEAM },
      agent: { id: "claude-code", model: { provider: "anthropic", id: "claude-haiku-5-5" } },
      mode: "auto",
      budget: { maxCostCents: 200, maxMinutes: null },
      instruction: "Summarize the week.",
      action: { kind: "chat" },
      triggers: [{ kind: "schedule", cron: "0 9 * * 1-5", timeZone: "Europe/London" }],
      limits: { maxRunsPerDay: 12 },
    });
    // Left out: the workspace's defaults.
    expect(createInput(filled())).not.toHaveProperty("agent");
    expect(createInput(filled())).not.toHaveProperty("budget");
    expect(createInput(filled({ action: "task", taskTitle: " {{routine}} {{date}} ", taskStatus: "backlog" })).action).toEqual({
      kind: "task",
      title: "{{routine}} {{date}}",
      description: "",
      status: "backlog",
    });
  });

  it("changes only what changed", () => {
    const draft = draftFromRoutine(routine);
    expect(updateInput(draft, routine)).toEqual({});
    expect(updateInput({ ...draft, name: "Daily brief" }, routine)).toEqual({ name: "Daily brief" });
    expect(updateInput({ ...draft, budget: "" }, routine)).toEqual({ budget: { maxCostCents: null, maxMinutes: null } });
    expect(updateInput({ ...draft, mode: "accept_edits", maxRunsPerDay: 10 }, routine)).toEqual({ mode: "accept_edits", limits: { maxRunsPerDay: 10 } });
    // A trigger added keeps the others' ids, so the webhook keeps its URL and secret.
    const added = updateInput({ ...draft, triggers: [...draft.triggers, newTrigger("event")] }, routine);
    expect(added.triggers?.map((trigger) => [trigger.kind, trigger.id])).toEqual([
      ["schedule", "s1"],
      ["webhook", "w1"],
      ["event", undefined],
    ]);
    expect(updateInput({ ...draft, description: "" }, { ...routine, description: "Old" })).toEqual({ description: null });
    expect(updateInput({ ...draft, modelKey: "anthropic/claude-sonnet-5-5" }, routine)).toEqual({
      agent: { id: "claude-code", model: { provider: "anthropic", id: "claude-sonnet-5-5" } },
    });
  });

  it("sends the effort picked, and back to the defaults (contracts/model-routing.md)", () => {
    expect(createInput(filled({ agentId: "otterflo", modelKey: "auto/auto", effort: "ultra" })).agent).toEqual({
      id: "otterflo",
      model: { provider: "auto", id: "auto" },
      effort: "ultra",
    });
    expect(createInput(filled({ agentId: "otterflo" })).agent).toEqual({ id: "otterflo" });
    const saved = { ...routine, agent: { ...routine.agent, effort: "high" as const } };
    const draft = draftFromRoutine(saved);
    expect(draft.effort).toBe("high");
    expect(updateInput(draft, saved)).toEqual({});
    expect(updateInput({ ...draft, effort: null }, saved)).toEqual({ agent: { id: "claude-code", model: { provider: "anthropic", id: "claude-haiku-5-5" }, effort: null } });
  });

  it("sends runs to a runner, and back to Otterflo cloud", () => {
    const mac = "runner:3f8e1c2a-0000-4000-8000-000000000001" as const;
    expect(createInput(filled({ agentId: "claude-code", where: mac })).agent).toEqual({ id: "claude-code", where: mac });
    expect(createInput(filled({ agentId: "claude-code" })).agent).toEqual({ id: "claude-code" });
    const draft = draftFromRoutine(routine);
    expect(draft.where).toBeNull();
    expect(updateInput({ ...draft, where: mac }, routine)).toEqual({
      agent: { id: "claude-code", model: { provider: "anthropic", id: "claude-haiku-5-5" }, where: mac },
    });
    const onMac = { ...routine, agent: { ...routine.agent, where: mac } };
    expect(draftFromRoutine(onMac).where).toBe(mac);
    expect(updateInput(draftFromRoutine(onMac), onMac)).toEqual({});
    // A model change alone leaves where out, so the runner stays.
    expect(updateInput({ ...draftFromRoutine(onMac), modelKey: "anthropic/claude-sonnet-5-5" }, onMac).agent).not.toHaveProperty("where");
    expect(updateInput({ ...draftFromRoutine(onMac), where: null }, onMac).agent).toMatchObject({ where: null });
  });

  it("keeps Automatic, where the workspace sends runs Otterflo starts (contracts/run-locations.md)", () => {
    expect(createInput(filled({ agentId: "claude-code", where: "auto" })).agent).toEqual({ id: "claude-code", where: "auto" });
    const automatic = { ...routine, agent: { ...routine.agent, where: "auto" } };
    expect(draftFromRoutine(automatic).where).toBe("auto");
    expect(updateInput(draftFromRoutine(automatic), automatic)).toEqual({});
    expect(updateInput({ ...draftFromRoutine(automatic), where: null }, automatic).agent).toMatchObject({ where: null });
  });

  it("counts the runs its schedules can start, not every one its limit allows", () => {
    const weekdays = newTrigger("schedule", "America/Chicago") as ScheduleTriggerDraft;
    weekdays.schedule = { ...weekdays.schedule, repeat: "weekdays", days: [1, 2, 3, 4, 5], time: "08:00" };
    const draft = { budget: "5", triggers: [weekdays], lanes: [], maxRunsPerDay: 24 };
    expect(runsADay(draft)).toBe(1);
    expect(dailyCap(draft, null)).toBe(500);
    expect(runsADay({ ...draft, triggers: [weekdays, { ...weekdays, key: "second" }] })).toBe(2);
    expect(runsADay({ ...draft, triggers: [{ ...weekdays, schedule: { ...weekdays.schedule, repeat: "hours", everyHours: 1 } }], maxRunsPerDay: 10 })).toBe(10);
    // A file that changes can start it as often as its limit says.
    expect(runsADay({ ...draft, triggers: [weekdays, newTrigger("event")] })).toBe(24);
  });

  it("adds up the day's cost cap", () => {
    expect(perRunCents({ budget: "2.00" }, 500)).toBe(200);
    expect(perRunCents({ budget: "" }, 500)).toBe(500);
    expect(perRunCents({ budget: "" }, null)).toBeNull();
    expect(perRunCents({ budget: "20" }, 500, 1000)).toBe(1000);
    expect(dailyCap({ budget: "2", triggers: [], lanes: [], maxRunsPerDay: 24 }, 500)).toBe(4800);
    expect(overRoleCap({ budget: "20" }, 1000)).toBe(true);
    expect(overRoleCap({ budget: "5" }, 1000)).toBe(false);
  });

  it("starts from templates", () => {
    const base = filled({ name: "", instruction: "" });
    const brief = draftFromTemplate("morning-brief", base, "Sales");
    expect(createInput(brief)).toMatchObject({ name: "Morning brief", triggers: [{ kind: "schedule", cron: "0 8 * * 1-5", timeZone: "Europe/London" }], action: { kind: "chat" } });
    expect(brief.instruction).toContain("Sales");
    const watch = draftFromTemplate("watch-folder", base, "Sales");
    expect(createInput(watch).triggers).toEqual([{ kind: "event", on: ["file.created"], path: "inbox/**", status: null }]);
    const hook = draftFromTemplate("webhook-task", base, "Sales");
    expect(createInput(hook)).toMatchObject({ triggers: [{ kind: "webhook" }], action: { kind: "task", status: "todo" } });
    for (const draft of [brief, watch, hook]) expect(draftProblems(draft)).toEqual([]);
  });
});

describe("a routine that changes while its form is open", () => {
  const LANES = [
    { id: "l1", name: "Sales", folder: { teamId: "t1", projectId: null, name: "Sales", path: "/Sales" }, keeper: null, inputs: [] },
    { id: "l2", name: "Marketing", folder: { teamId: "t2", projectId: null, name: "Marketing", path: "/Marketing" }, keeper: null, inputs: [] },
  ];

  it("sends only what the person changed, and shows the rest as it is now", () => {
    const draft = { ...draftFromRoutine(routine), name: "Daily brief" };
    // Meanwhile an agent changed what it does, its model and one of its limits.
    const now: Routine = { ...routine, instruction: "Lead with the customer.", agent: { ...routine.agent, model: { provider: "anthropic", id: "claude-sonnet-5-5" } }, limits: { ...routine.limits, maxRunsPerDay: 6 } };
    const next = rebased(draft, routine, now);
    expect(next).toMatchObject({ name: "Daily brief", instruction: "Lead with the customer.", modelKey: "anthropic/claude-sonnet-5-5", maxRunsPerDay: 6 });
    expect(updateInput(next, now)).toEqual({ name: "Daily brief" });
  });

  it("keeps what the person changed, also where the other changed the same thing", () => {
    const next = rebased({ ...draftFromRoutine(routine), instruction: "Mine." }, routine, { ...routine, instruction: "Theirs." });
    expect(updateInput(next, { ...routine, instruction: "Theirs." })).toEqual({ instruction: "Mine." });
  });

  it("goes through the triggers one by one", () => {
    const draft = draftFromRoutine(routine);
    const [schedule, webhook] = draft.triggers as [ScheduleTriggerDraft, ...typeof draft.triggers];
    const later = { ...schedule, schedule: { ...schedule.schedule, time: "10:00" } };
    // The person moved the schedule and added a change in the folder; an agent added a GitHub trigger.
    const now: Routine = { ...routine, triggers: [...routine.triggers, { id: "g1", kind: "github", on: ["check.failed"] }] };
    const next = rebased({ ...draft, triggers: [later, webhook!, newTrigger("event")] }, routine, now);
    expect(updateInput(next, now).triggers?.map((trigger) => [trigger.kind, trigger.id])).toEqual([
      ["schedule", "s1"],
      ["webhook", "w1"],
      ["event", undefined],
      ["github", "g1"],
    ]);
    expect(updateInput(next, now).triggers?.[0]).toMatchObject({ cron: "0 10 * * 1-5" });
    // A row stays the same one on screen.
    expect(next.triggers[1]!.key).toBe(webhook!.key);
  });

  it("leaves out what someone took away, and takes away what the person did", () => {
    const [schedule, webhook] = routine.triggers;
    expect(rebased(draftFromRoutine(routine), routine, { ...routine, triggers: [schedule!] }).triggers.map((trigger) => trigger.kind)).toEqual(["schedule"]);
    const draft = draftFromRoutine(routine);
    const without = rebased({ ...draft, triggers: draft.triggers.slice(1) }, routine, { ...routine, name: "Daily brief" });
    expect(updateInput(without, { ...routine, name: "Daily brief" })).toEqual({ triggers: [{ id: webhook!.id, kind: "webhook" }] });
  });

  it("goes through the lanes one by one", () => {
    const was: Routine = { ...routine, lanes: LANES };
    const draft = draftFromRoutine(was);
    const renamed = { ...draft, lanes: [{ ...draft.lanes[0]!, name: "Sales, daily" }, draft.lanes[1]!] };
    const now: Routine = { ...was, lanes: [LANES[0]!, { ...LANES[1]!, inputs: [{ name: "Tone", value: "Short" }] }] };
    expect(updateInput(rebased(renamed, was, now), now).lanes).toEqual([
      { id: "l1", name: "Sales, daily", folder: { teamId: "t1" }, keeperId: null, inputs: [] },
      { id: "l2", name: "Marketing", folder: { teamId: "t2" }, keeperId: null, inputs: [{ name: "Tone", value: "Short" }] },
    ]);
  });
});

describe("plan first", () => {
  it("is off by default, and a server from before it never sees it unless it is on", () => {
    expect(createInput(filled())).not.toHaveProperty("planFirst");
    expect(createInput(filled({ planFirst: true }))).toMatchObject({ mode: "auto", planFirst: true });
  });

  it("reads a saved routine's, and sends it only when it changed", () => {
    expect(draftFromRoutine(routine).planFirst).toBe(false);
    expect(updateInput({ ...draftFromRoutine(routine), planFirst: true }, routine)).toEqual({ planFirst: true });
    const planning = { ...routine, planFirst: true };
    expect(draftFromRoutine(planning).planFirst).toBe(true);
    expect(updateInput(draftFromRoutine(planning), planning)).toEqual({});
    expect(updateInput({ ...draftFromRoutine(planning), planFirst: false }, planning)).toEqual({ planFirst: false });
  });
});
