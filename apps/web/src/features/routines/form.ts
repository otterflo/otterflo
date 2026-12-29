import { formatCents, parseDollars } from "@/features/spend/money";
import type { Effort } from "@/lib/effort";
import { checkCron } from "./cron";
import { emptyKeeper, keeperDraft, keeperInput, LANE_LIMITS, laneChanges, laneDraft, laneInput, laneProblems, lanesInput, type KeeperDraft, type LaneDraft } from "./lanes";
import type { TemplateId } from "./paths";
import {
  newTrigger,
  triggerDraft,
  triggerInput,
  triggerProblem,
  triggersProblem,
  type EventTriggerDraft,
  type ScheduleTriggerDraft,
  type TriggerDraft,
} from "./triggers";
import type { CreateRoutineInput, Routine, RoutineActionInput, RunMode, TriggerInput, UpdateRoutineInput } from "./types";

/*
 * A routine's settings as plain state: what the person filled in, what it sends
 * (a create, or a change with only what changed), why it can't be saved yet, and the day's cost
 * cap it adds up to. Tested on its own (__tests__/form.test.ts).
 */

export const LIMITS = {
  name: 100,
  description: 2_000,
  instruction: 8_000,
  title: 200,
  taskDescription: 20_000,
  maxRunsPerDay: 288,
  defaultRunsPerDay: 24,
} as const;

export interface RoutineDraft {
  name: string;
  description: string;
  teamId: string | null;
  projectId: string | null;
  instruction: string;
  /** null: the workspace's default agent, saved as it is at creation. */
  agentId: string | null;
  /** `provider/id`; null: the agent's default model. */
  modelKey: string | null;
  /** How hard its runs think (contracts/model-routing.md); null: the defaults. The built-in agent's only. */
  effort: Effort | null;
  /**
   * A remote runner every firing's run goes to, `runner:<id>`; `auto`: where the workspace
   * sends runs Otterflo starts (contracts/run-locations.md); null: Otterflo cloud.
   */
  where: `runner:${string}` | "auto" | null;
  triggers: TriggerDraft[];
  /** The folders it works for, one run each per firing; empty without (contracts/routines.md, "Lanes"). */
  lanes: LaneDraft[];
  /** Who keeps what it makes, by when, and the backup. */
  keeper: KeeperDraft;
  maxLanesAtOnce: number;
  action: "chat" | "task";
  taskTitle: string;
  taskDescription: string;
  taskStatus: string;
  mode: RunMode;
  /** Its runs plan first: no changes until the owner approves the plan (contracts/agent-runs.md, "Plan first"); left out: off. */
  planFirst?: boolean;
  /** Dollars a run as typed; empty: the workspace's default. */
  budget: string;
  /** Kept as it was: the form doesn't change it. */
  maxMinutes: number | null;
  maxRunsPerDay: number;
  /** Agents each run may start (features/swarms/routine-field.tsx); left out: none. */
  maxHelpers?: number;
}

export function emptyDraft(options: { teamId?: string | null; projectId?: string | null; timeZone?: string } = {}): RoutineDraft {
  return {
    name: "",
    description: "",
    teamId: options.teamId ?? null,
    projectId: options.projectId ?? null,
    instruction: "",
    agentId: null,
    modelKey: null,
    effort: null,
    where: null,
    triggers: [newTrigger("schedule", options.timeZone)],
    lanes: [],
    keeper: emptyKeeper(options.timeZone ?? "UTC"),
    maxLanesAtOnce: LANE_LIMITS.defaultLanesAtOnce,
    action: "chat",
    taskTitle: "{{routine}} {{date}}",
    taskDescription: "",
    taskStatus: "todo",
    mode: "auto",
    budget: "",
    maxMinutes: null,
    maxRunsPerDay: LIMITS.defaultRunsPerDay,
  };
}

const dollarsText = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));

/** The runner a saved routine's runs go to, `auto`, or null for Otterflo cloud. */
function savedWhere(routine: Pick<Routine, "agent">): `runner:${string}` | "auto" | null {
  const where = routine.agent.where;
  if (where === "auto") return "auto";
  return where && where.startsWith("runner:") && where.length > "runner:".length ? (where as `runner:${string}`) : null;
}

/** A saved routine in the form, for its owner to change. */
export function draftFromRoutine(routine: Routine): RoutineDraft {
  return {
    name: routine.name,
    description: routine.description,
    teamId: routine.folder.teamId,
    projectId: routine.folder.projectId,
    instruction: routine.instruction,
    agentId: routine.agent.id,
    modelKey: `${routine.agent.model.provider}/${routine.agent.model.id}`,
    effort: routine.agent.effort ?? null,
    where: savedWhere(routine),
    triggers: routine.triggers.map(triggerDraft),
    lanes: routine.lanes.map(laneDraft),
    keeper: keeperDraft(routine.keeper, routine.triggers.find((trigger) => trigger.kind === "schedule")?.timeZone ?? "UTC"),
    maxLanesAtOnce: routine.limits.maxLanesAtOnce,
    action: routine.action.kind,
    taskTitle: routine.action.kind === "task" ? routine.action.title : "{{routine}} {{date}}",
    taskDescription: routine.action.kind === "task" ? routine.action.description : "",
    taskStatus: routine.action.kind === "task" ? routine.action.status : "todo",
    mode: routine.mode,
    planFirst: routine.planFirst === true,
    budget: dollarsText(routine.budget.maxCostCents),
    maxMinutes: routine.budget.maxMinutes,
    maxRunsPerDay: routine.limits.maxRunsPerDay,
    maxHelpers: routine.limits.maxHelpers ?? 0,
  };
}

/**
 * A list the person changed, on top of how it is now, one by one: what they left alone is as it is now,
 * what they changed is theirs, and what someone else added or took out meanwhile stays so.
 */
function rebasedList<T extends { key: string; id?: string | null }>(mine: readonly T[], was: readonly T[], now: readonly T[], sent: (item: T) => unknown): T[] {
  const old = new Map(was.map((item) => [item.id, item]));
  const current = new Map(now.map((item) => [item.id, item]));
  const kept = mine.flatMap((item) => {
    const before = item.id ? old.get(item.id) : undefined;
    if (!before) return [item];
    const theirs = current.get(item.id);
    if (!same(sent(item), sent(before))) return [theirs ? item : { ...item, id: undefined }];
    // The same row on screen, so what is open or typed in it stays.
    return theirs ? [{ ...theirs, key: item.key }] : [];
  });
  return [...kept, ...now.filter((item) => !old.has(item.id))];
}

/**
 * The form of a routine that changed while it was open, by an agent or on another screen: what the
 * person hasn't touched is as it is now, and only what they changed is sent.
 */
export function rebased(draft: RoutineDraft, was: Routine, now: Routine): RoutineDraft {
  const before = draftFromRoutine(was);
  const after = draftFromRoutine(now);
  const untouched = Object.fromEntries(Object.entries(after).filter(([field]) => same(draft[field as keyof RoutineDraft], before[field as keyof RoutineDraft])));
  return {
    ...draft,
    ...untouched,
    triggers: rebasedList(draft.triggers, before.triggers, after.triggers, triggerInput),
    lanes: rebasedList(draft.lanes, before.lanes, after.lanes, laneInput),
  };
}

// Templates ------------------------------------------------------------------------------------

/** A template's routine in the form, in its folder. */
export function draftFromTemplate(id: TemplateId, base: RoutineDraft, folderName: string): RoutineDraft {
  switch (id) {
    case "morning-brief": {
      const zone = base.triggers.find((trigger): trigger is ScheduleTriggerDraft => trigger.kind === "schedule")?.schedule.timeZone;
      const schedule = newTrigger("schedule", zone) as ScheduleTriggerDraft;
      schedule.schedule = { ...schedule.schedule, repeat: "weekdays", days: [1, 2, 3, 4, 5], time: "08:00" };
      return {
        ...base,
        name: "Morning brief",
        instruction: `Summarize yesterday for ${folderName}: what changed in its files, tasks that moved, and anything waiting In review. Keep it under 12 lines, link everything, and flag anything blocked for more than a day.`,
        triggers: [schedule],
        action: "chat",
      };
    }
    case "watch-folder": {
      const event = { ...(newTrigger("event") as EventTriggerDraft), on: ["file.created"], path: "inbox/**" } satisfies EventTriggerDraft;
      return {
        ...base,
        name: "Watch a folder",
        instruction: "Read each new file in inbox/ and post a short summary: what it is, who it's from, and what needs doing.",
        triggers: [event],
        action: "chat",
      };
    }
    case "webhook-task":
      return {
        ...base,
        name: "Webhook to task",
        instruction: "Read the webhook's body. Do what it asks within this folder, and say in the task what you did.",
        triggers: [newTrigger("webhook")],
        action: "task",
        taskTitle: "{{routine}} {{date}} {{time}}",
        taskStatus: "todo",
      };
  }
}

// Checks --------------------------------------------------------------------------------------

export type DraftField = "name" | "folder" | "instruction" | "triggers" | "taskTitle" | "budget" | "maxRunsPerDay" | "description" | "taskDescription" | "lanes" | "keeper";

export interface DraftProblem {
  field: DraftField;
  /** For a trigger's own problem. */
  triggerKey?: string;
  /** For a lane's own problem. */
  laneKey?: string;
  message: string;
}

const ONE_LINE = /^[^\r\n]*$/;

/** Why the form can't be saved yet; empty when it can. */
export function draftProblems(draft: RoutineDraft): DraftProblem[] {
  const problems: DraftProblem[] = [];
  const name = draft.name.trim();
  if (!name) problems.push({ field: "name", message: "Give it a name." });
  else if (name.length > LIMITS.name) problems.push({ field: "name", message: `A name is at most ${LIMITS.name} characters.` });
  else if (!ONE_LINE.test(name)) problems.push({ field: "name", message: "A name is one line." });
  if (draft.description.length > LIMITS.description) problems.push({ field: "description", message: `A description is at most ${LIMITS.description.toLocaleString("en-US")} characters.` });
  if (!draft.teamId) problems.push({ field: "folder", message: "Pick a folder." });
  if (!draft.instruction.trim()) problems.push({ field: "instruction", message: "Say what to do each time." });
  else if (draft.instruction.length > LIMITS.instruction) problems.push({ field: "instruction", message: `An instruction is at most ${LIMITS.instruction.toLocaleString("en-US")} characters.` });
  const listProblem = triggersProblem(draft.triggers);
  if (listProblem) problems.push({ field: "triggers", message: listProblem });
  for (const trigger of draft.triggers) {
    const problem = triggerProblem(trigger);
    if (problem) problems.push({ field: "triggers", triggerKey: trigger.key, message: problem });
  }
  if (draft.action === "task") {
    const title = draft.taskTitle.trim();
    if (!title) problems.push({ field: "taskTitle", message: "Give its tasks a title." });
    else if (title.length > LIMITS.title || !ONE_LINE.test(title)) problems.push({ field: "taskTitle", message: `A title is one line of at most ${LIMITS.title} characters.` });
    if (draft.taskDescription.length > LIMITS.taskDescription) problems.push({ field: "taskDescription", message: "That description is too long." });
  }
  if (draft.budget.trim() && (parseDollars(draft.budget) === null || parseDollars(draft.budget)! < 1)) {
    problems.push({ field: "budget", message: "Enter an amount, such as 2.00." });
  }
  if (!Number.isInteger(draft.maxRunsPerDay) || draft.maxRunsPerDay < 1 || draft.maxRunsPerDay > LIMITS.maxRunsPerDay) {
    problems.push({ field: "maxRunsPerDay", message: `From 1 to ${LIMITS.maxRunsPerDay} runs a day.` });
  }
  problems.push(...laneProblems(draft));
  return problems;
}

// What it sends -------------------------------------------------------------------------------

function modelOf(key: string | null): { provider: string; id: string } | undefined {
  if (!key) return undefined;
  const slash = key.indexOf("/");
  return slash > 0 ? { provider: key.slice(0, slash), id: key.slice(slash + 1) } : undefined;
}

function actionInput(draft: RoutineDraft): RoutineActionInput {
  if (draft.action === "chat") return { kind: "chat" };
  return { kind: "task", title: draft.taskTitle.trim(), description: draft.taskDescription, status: draft.taskStatus };
}

function budgetInput(draft: RoutineDraft): { maxCostCents: number | null; maxMinutes: number | null } {
  return { maxCostCents: draft.budget.trim() ? parseDollars(draft.budget) : null, maxMinutes: draft.maxMinutes };
}

/** `POST /v1/workspaces/:id/routines`. Call once `draftProblems` is empty. */
export function createInput(draft: RoutineDraft): CreateRoutineInput {
  const model = modelOf(draft.modelKey);
  const description = draft.description.trim();
  const budget = budgetInput(draft);
  return {
    name: draft.name.trim(),
    ...(description ? { description } : {}),
    folder: { teamId: draft.teamId!, ...(draft.projectId ? { projectId: draft.projectId } : {}) },
    ...(draft.agentId
      ? { agent: { id: draft.agentId, ...(model ? { model } : {}), ...(draft.where ? { where: draft.where } : {}), ...(draft.effort ? { effort: draft.effort } : {}) } }
      : {}),
    mode: draft.mode,
    // Off is the default: a server from before plan first never sees it unless it is on.
    ...(draft.planFirst ? { planFirst: true } : {}),
    ...(budget.maxCostCents !== null || budget.maxMinutes !== null ? { budget } : {}),
    instruction: draft.instruction,
    action: actionInput(draft),
    triggers: draft.triggers.map(triggerInput),
    // A server from before agents started agents never sees `maxHelpers` unless it is set.
    limits: {
      maxRunsPerDay: draft.maxRunsPerDay,
      ...(draft.lanes.length ? { maxLanesAtOnce: draft.maxLanesAtOnce } : {}),
      ...(draft.maxHelpers ? { maxHelpers: draft.maxHelpers } : {}),
    },
    ...(draft.lanes.length ? { lanes: lanesInput(draft.lanes) } : {}),
    ...(draft.keeper.userId ? { keeper: keeperInput(draft.keeper) } : {}),
  };
}

/** A saved trigger as the editor would send it back, to compare. */
function savedTriggerInput(trigger: Routine["triggers"][number]): TriggerInput {
  return triggerInput(triggerDraft(trigger));
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** `PATCH /v1/routines/:id`: only the fields that changed. Empty when nothing did. */
export function updateInput(draft: RoutineDraft, routine: Routine): UpdateRoutineInput {
  const input: UpdateRoutineInput = {};
  const name = draft.name.trim();
  if (name !== routine.name) input.name = name;
  const description = draft.description.trim();
  if (description !== routine.description) input.description = description || null;
  if (draft.teamId && (draft.teamId !== routine.folder.teamId || (draft.projectId ?? null) !== (routine.folder.projectId ?? null))) {
    input.folder = { teamId: draft.teamId, projectId: draft.projectId ?? null };
  }
  const model = modelOf(draft.modelKey);
  const whereChanged = draft.where !== savedWhere(routine);
  const effortChanged = draft.effort !== (routine.agent.effort ?? null);
  if (
    draft.agentId &&
    (draft.agentId !== routine.agent.id ||
      whereChanged ||
      effortChanged ||
      (model && !same(model, { provider: routine.agent.model.provider, id: routine.agent.model.id })))
  ) {
    // `where` left out keeps the saved one; null sends the runs back to Otterflo cloud. `effort` likewise; null: the defaults.
    input.agent = { id: draft.agentId, ...(model ? { model } : {}), ...(whereChanged ? { where: draft.where } : {}), ...(effortChanged ? { effort: draft.effort } : {}) };
  }
  if (draft.mode !== routine.mode) input.mode = draft.mode;
  if ((draft.planFirst ?? false) !== (routine.planFirst ?? false)) input.planFirst = draft.planFirst ?? false;
  const budget = budgetInput(draft);
  if (budget.maxCostCents !== routine.budget.maxCostCents || budget.maxMinutes !== routine.budget.maxMinutes) input.budget = budget;
  if (draft.instruction !== routine.instruction) input.instruction = draft.instruction;
  const action = actionInput(draft);
  const savedAction: RoutineActionInput =
    routine.action.kind === "chat" ? { kind: "chat" } : { kind: "task", title: routine.action.title, description: routine.action.description, status: routine.action.status };
  if (!same(action, savedAction)) input.action = action;
  const triggers = draft.triggers.map(triggerInput);
  if (!same(triggers, routine.triggers.map(savedTriggerInput))) input.triggers = triggers;
  if (draft.maxRunsPerDay !== routine.limits.maxRunsPerDay) input.limits = { maxRunsPerDay: draft.maxRunsPerDay };
  const { maxLanesAtOnce, ...lanes } = laneChanges(draft, routine);
  if (maxLanesAtOnce !== undefined) input.limits = { ...input.limits, maxLanesAtOnce };
  // Agents each run may start (features/swarms): sent only when it changed.
  if ((draft.maxHelpers ?? 0) !== (routine.limits.maxHelpers ?? 0)) input.limits = { ...input.limits, maxHelpers: draft.maxHelpers ?? 0 };
  return Object.assign(input, lanes);
}

// Cost cap ------------------------------------------------------------------------------------

/** What one run may spend: the budget typed, else the workspace's default, cut to the role's cap. */
export function perRunCents(draft: Pick<RoutineDraft, "budget">, defaultCents: number | null, roleCapCents?: number | null): number | null {
  const typed = draft.budget.trim() ? parseDollars(draft.budget) : null;
  const cents = typed ?? defaultCents;
  if (cents === null) return null;
  return roleCapCents ? Math.min(cents, roleCapCents) : cents;
}

/** The most runs a day it can have: as many as its schedules start when nothing else does, and never more than its limit. */
export function runsADay({ triggers, lanes, maxRunsPerDay }: Pick<RoutineDraft, "triggers" | "lanes" | "maxRunsPerDay">): number {
  if (!triggers.length) return maxRunsPerDay;
  let starts = 0;
  for (const trigger of triggers) {
    const input = triggerInput(trigger);
    const cron = input.kind === "schedule" ? checkCron(input.cron) : null;
    if (!cron?.ok) return maxRunsPerDay;
    starts += cron.fields.hour.length * cron.fields.minute.length;
  }
  return Math.min(maxRunsPerDay, starts * Math.max(1, lanes.length));
}

/** The most a day of runs can cost: a run's budget times the runs a day. */
export function dailyCap(draft: Pick<RoutineDraft, "budget" | "triggers" | "lanes" | "maxRunsPerDay">, defaultCents: number | null, roleCapCents?: number | null): number | null {
  const perRun = perRunCents(draft, defaultCents, roleCapCents);
  return perRun === null ? null : perRun * runsADay(draft);
}

/** Whether a typed budget is above what the person's role may give one run (the API answers `403`). */
export function overRoleCap(draft: Pick<RoutineDraft, "budget">, roleCapCents: number | null | undefined): boolean {
  const typed = draft.budget.trim() ? parseDollars(draft.budget) : null;
  return Boolean(typed && roleCapCents && typed > roleCapCents);
}

export { formatCents };
