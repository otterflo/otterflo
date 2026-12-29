import { useStoredPick } from "@/features/chats/stored-picks";
import { personKey } from "@/lib/person-storage";
import type { Routine, TriggerKind } from "./types";

/*
 * Which routines a person looks at: by what starts them, by what a run of them makes, or only their
 * own. One choice for the side panel and for the list beside it, kept for this person on this device.
 * The team folder isn't part of it: that one is in the address (features/side-panel/team-filter.ts).
 */

type ActionKind = Routine["action"]["kind"];

export interface RoutineFilter {
  /** None is any. */
  triggers: readonly TriggerKind[];
  action: ActionKind | null;
  mine: boolean;
}

export const NO_FILTER: RoutineFilter = { triggers: [], action: null, mine: false };

export const TRIGGER_CHOICES: ReadonlyArray<{ kind: TriggerKind; label: string }> = [
  { kind: "schedule", label: "Schedule" },
  { kind: "event", label: "Changes" },
  { kind: "webhook", label: "Webhook" },
  { kind: "plugin", label: "Email" },
  { kind: "github", label: "GitHub" },
];

export const ACTION_CHOICES: ReadonlyArray<{ kind: ActionKind; label: string }> = [
  { kind: "chat", label: "Writes in its chat" },
  { kind: "task", label: "Makes a task" },
];

export function filterRoutines(routines: readonly Routine[], filter: RoutineFilter, userId: string): Routine[] {
  return routines.filter(
    (routine) =>
      (filter.triggers.length === 0 || routine.triggers.some((trigger) => filter.triggers.includes(trigger.kind))) &&
      (filter.action === null || routine.action.kind === filter.action) &&
      (!filter.mine || routine.owner.userId === userId),
  );
}

export const filterCount = (filter: RoutineFilter): number => filter.triggers.length + (filter.action ? 1 : 0) + (filter.mine ? 1 : 0);

/** A trigger's kind in or out. */
export function toggleTrigger(filter: RoutineFilter, kind: TriggerKind): RoutineFilter {
  return { ...filter, triggers: filter.triggers.includes(kind) ? filter.triggers.filter((each) => each !== kind) : [...filter.triggers, kind] };
}

/** What is on, in the order of the menu: "Only mine", "Schedule, Email · Makes a task". */
export function filterWords(filter: RoutineFilter): string {
  const triggers = TRIGGER_CHOICES.filter((choice) => filter.triggers.includes(choice.kind)).map((choice) => choice.label);
  const action = ACTION_CHOICES.find((choice) => choice.kind === filter.action)?.label;
  return [triggers.join(", "), action, filter.mine ? "Only mine" : ""].filter(Boolean).join(" · ");
}

/** Whether what this device kept is still a filter. One with a kind this app doesn't know hides everything, so it isn't. */
export function isRoutineFilter(value: unknown): value is RoutineFilter {
  if (!value || typeof value !== "object") return false;
  const { triggers, action, mine } = value as Partial<Record<keyof RoutineFilter, unknown>>;
  return (
    Array.isArray(triggers) &&
    triggers.every((kind) => TRIGGER_CHOICES.some((choice) => choice.kind === kind)) &&
    (action === null || ACTION_CHOICES.some((choice) => choice.kind === action)) &&
    typeof mine === "boolean"
  );
}

/** The person's filter, the same in the panel and the list. */
export const useRoutineFilter = (workspaceId: string) => useStoredPick<RoutineFilter>(personKey(`otterflo.routines.${workspaceId}.filter`), NO_FILTER, isRoutineFilter);
