import { describePlugin } from "./plugin-triggers";
import { describeSchedule } from "./cron";
import { emptyDraft, LIMITS, type RoutineDraft } from "./form";
import { describeEvent, triggerDraft } from "./triggers";
import type { EventKind, RunMode, Trigger } from "./types";
import { EVENT_KINDS } from "./types";

/*
 * A routine an agent asks to create (W53): the MCP tool `create_routine` (contracts/routines.md,
 * "MCP tools") holds its call for the person's approval, and the approval card shows what it
 * would make instead of the raw input. "Edit in full" opens the same routine in the form. Plain
 * functions over the tool's input, which comes from the agent: every field is checked, never
 * trusted.
 */

export const PROPOSAL_TOOLS = new Set(["create_routine"]);

export interface RoutineProposal {
  name: string;
  description: string;
  team: string;
  project: string | null;
  instruction: string;
  triggers: Trigger[];
  action: { kind: "chat" } | { kind: "task"; title: string; description: string; status: string };
  agent: string | null;
  model: { provider: string; id: string } | null;
  mode: RunMode;
  budget: { maxCostCents: number | null; maxMinutes: number | null };
  maxRunsPerDay: number;
}

const text = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() && value.length <= max ? value : null);
const MODES: readonly RunMode[] = ["ask_before_changes", "accept_edits", "full_access"];
const whole = (value: unknown, min: number, max: number): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : null;

function readTrigger(value: unknown, index: number): Trigger | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  const id = `proposed-${index}`;
  switch (input.kind) {
    case "schedule": {
      const cron = text(input.cron, 200);
      if (!cron) return null;
      return { id, kind: "schedule", cron, timeZone: text(input.timeZone, 64) ?? "UTC", nextAt: null };
    }
    case "event": {
      const on = Array.isArray(input.on) ? input.on.filter((kind): kind is EventKind => EVENT_KINDS.includes(kind as EventKind)) : [];
      if (!on.length) return null;
      const status = Array.isArray(input.status) ? input.status.filter((entry): entry is string => typeof entry === "string") : null;
      return { id, kind: "event", on, path: text(input.path, 200), status: status?.length ? status : null };
    }
    case "webhook":
      return { id, kind: "webhook", hookId: "", url: "" };
    default:
      return null;
  }
}

/** The proposal in an approval's input, or null when it isn't one the card can show. */
export function readProposal(input: unknown): RoutineProposal | null {
  if (!input || typeof input !== "object") return null;
  const value = input as Record<string, unknown>;
  const name = text(value.name, LIMITS.name);
  const team = text(value.team, 100);
  const instruction = text(value.instruction, LIMITS.instruction);
  const triggers = Array.isArray(value.triggers) ? value.triggers.map(readTrigger) : [];
  if (!name || !team || !instruction || triggers.length === 0 || triggers.some((trigger) => trigger === null)) return null;
  const action = value.action as Record<string, unknown> | undefined;
  const budget = (value.budget ?? {}) as Record<string, unknown>;
  const model = value.model as Record<string, unknown> | undefined;
  return {
    name,
    description: typeof value.description === "string" ? value.description.slice(0, LIMITS.description) : "",
    team,
    project: text(value.project, 200),
    instruction,
    triggers: triggers as Trigger[],
    action:
      action?.kind === "task"
        ? {
            kind: "task",
            title: text(action.title, LIMITS.title) ?? "{{routine}} {{date}}",
            description: typeof action.description === "string" ? action.description : "",
            status: text(action.status, 40) ?? "todo",
          }
        : { kind: "chat" },
    agent: text(value.agent, 64),
    model: model && typeof model.provider === "string" && typeof model.id === "string" ? { provider: model.provider, id: model.id } : null,
    mode: MODES.includes(value.mode as RunMode) ? (value.mode as RunMode) : "ask_before_changes",
    budget: { maxCostCents: whole(budget.maxCostCents, 1, 1_000_000), maxMinutes: whole(budget.maxMinutes, 1, 24 * 60) },
    maxRunsPerDay: whole(value.maxRunsPerDay, 1, LIMITS.maxRunsPerDay) ?? LIMITS.defaultRunsPerDay,
  };
}

/** The first trigger in words, for the card's title: "Morning brief, weekdays at 8:00". */
export function proposalTriggerWords(trigger: Trigger): string {
  switch (trigger.kind) {
    case "schedule":
      return describeSchedule(trigger.cron, trigger.timeZone);
    case "event":
      return describeEvent(trigger);
    case "webhook":
      return "On a signed webhook";
    case "plugin":
      return describePlugin(trigger, trigger.account?.handle ?? null);
  }
}

/** A team the person can see, by the name, key or id the agent gave. */
export function findTeam<T extends { id: string; name: string; key?: string }>(teams: readonly T[], ref: string): T | null {
  const wanted = ref.trim().toLowerCase();
  return teams.find((team) => team.id === ref || team.name.toLowerCase() === wanted || team.key?.toLowerCase() === wanted) ?? null;
}

/** The proposal in the form, in the folder it names when the person can see it. */
export function draftFromProposal(
  proposal: RoutineProposal,
  folder: { teamId: string | null; projectId: string | null },
  timeZone?: string,
): RoutineDraft {
  const base = emptyDraft({ teamId: folder.teamId, projectId: folder.projectId, timeZone });
  return {
    ...base,
    name: proposal.name,
    description: proposal.description,
    instruction: proposal.instruction,
    agentId: proposal.agent,
    modelKey: proposal.model ? `${proposal.model.provider}/${proposal.model.id}` : null,
    // Without ids, each is a new trigger.
    triggers: proposal.triggers.map((trigger) => {
      const draft = triggerDraft(trigger);
      delete draft.id;
      if (draft.kind === "webhook") delete draft.url;
      return draft;
    }),
    action: proposal.action.kind,
    ...(proposal.action.kind === "task" ? { taskTitle: proposal.action.title, taskDescription: proposal.action.description, taskStatus: proposal.action.status } : {}),
    mode: proposal.mode,
    budget: proposal.budget.maxCostCents ? (proposal.budget.maxCostCents / 100).toFixed(2) : "",
    maxMinutes: proposal.budget.maxMinutes,
    maxRunsPerDay: proposal.maxRunsPerDay,
  };
}
