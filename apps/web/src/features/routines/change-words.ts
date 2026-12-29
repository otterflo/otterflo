import { taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { lineHunks } from "@/features/changes/line-diff";
import type { LineWords } from "@/features/changes/thing-history";
import { formatCents } from "@/features/spend/money";
import { modelLabel } from "@/features/tasks/format";
import { runModeLabels } from "@/features/tasks/picker-state";
import { effortLabels } from "@/lib/effort";
import { atTime } from "@/lib/time";
import { deadlineText } from "./lanes";
import { describeTrigger } from "./triggers";
import type { KeeperInput, LaneInput, Routine, Trigger, TriggerInput, UpdateRoutineInput } from "./types";
import type { RoutineChange } from "./versions";

/*
 * What a change did to a routine's settings, each as it was and as it became, in the words its page
 * and its settings use for them. Its instructions are shown line by line instead (./change-view.tsx).
 */

/** What the ids in a change are called. */
export interface Names {
  folder: (folder: { teamId: string; projectId?: string | null }) => string;
  person: (userId: string) => string;
  agent: (id: string) => string;
  /** Where its runs go: a server's name, "Otterflo cloud". */
  place: (where: string | null) => string;
  /** A plugin account's handle, while the routine still has it. */
  account: (id: string) => string | null;
}

export interface ChangedFact {
  label: string;
  before: string;
  after: string;
}

const NONE = "None";
const USUAL = "As in the workspace’s settings";

export function changedFacts({ before, after, fields }: Pick<RoutineChange, "before" | "after" | "fields">, names: Names): ChangedFact[] {
  const facts: ChangedFact[] = [];
  /** Nothing for a field the change didn't touch, or that reads the same on both sides. */
  const add = <Value>(label: string, valueOf: (input: UpdateRoutineInput) => Value | undefined, words: (value: Value) => string) => {
    if (!before || !after) return;
    const say = (value: Value | undefined) => (value === undefined ? NONE : words(value));
    const [was, now] = [say(valueOf(before)), say(valueOf(after))];
    if (was !== now) facts.push({ label, before: was, after: now });
  };

  add("Name", ({ name }) => name, (name) => name);
  add("Description", ({ description }) => description, (description) => description || NONE);
  add("Folder", ({ folder }) => folder, names.folder);
  add("When it runs", ({ triggers }) => triggers, (triggers) => lines(triggers.map((trigger) => describeTrigger(asTrigger(trigger, names)))));
  add("Agent", ({ agent }) => agent?.id, names.agent);
  add("Model", ({ agent }) => agent?.model?.id, modelLabel);
  add("Effort", ({ agent }) => agent?.effort, (effort) => (effort ? effortLabels[effort] : USUAL));
  add("Runs on", ({ agent }) => agent && (agent.where ?? "cloud"), (where) => names.place(where === "cloud" ? null : where));
  add("Mode", ({ mode }) => mode, (mode) => runModeLabels[mode] ?? mode);
  add("Plan first", ({ planFirst }) => planFirst, onOff);
  add("Each run", ({ action }) => action?.kind, (kind) => (kind === "chat" ? "Writes in its chat" : "Makes a task and starts it"));
  add("Its tasks’ title", ({ action }) => (action?.kind === "task" ? action.title : undefined), (title) => title);
  add("Its tasks’ description", ({ action }) => (action?.kind === "task" ? action.description : undefined), (description) => description || NONE);
  add("Its tasks start in", ({ action }) => (action?.kind === "task" ? action.status : undefined), (status) => (taskStatusLabels as Record<string, string>)[status] ?? status);
  add("Lanes", ({ lanes }) => lanes, (lanes) => lines(lanes.map((lane) => laneWords(lane, names))));
  add("Who checks it", ({ keeper }) => (keeper === undefined ? undefined : { keeper }), ({ keeper }) => checkerWords(keeper, names));
  add("Budget for a run", ({ budget }) => budget && has(budget, "maxCostCents"), ({ value }) => (value === null ? USUAL : formatCents(value)));
  add("Time for a run", ({ budget }) => budget && has(budget, "maxMinutes"), ({ value }) => (value === null ? USUAL : `${value} ${value === 1 ? "minute" : "minutes"}`));
  add("Runs a day at most", ({ limits }) => limits?.maxRunsPerDay, String);
  add("Lanes at once", ({ limits }) => limits?.maxLanesAtOnce, String);
  add("Agents each run may start", ({ limits }) => limits?.maxHelpers, (count) => (count ? String(count) : NONE));
  if (fields.includes("webhookSecret")) facts.push({ label: "The webhook’s secret", before: "The old one", after: "A new one" });
  return facts;
}

const onOff = (on: boolean) => (on ? "On" : "Off");
const lines = (all: readonly string[]) => all.join("\n") || NONE;

/** A part that may be null, which means something, unless it isn't there. */
function has<Part extends string>(parts: { [key in Part]?: number | null }, part: Part): { value: number | null } | undefined {
  const value = parts[part];
  return value === undefined ? undefined : { value };
}

/** A trigger as it was sent, as one that reads like the routine's own. */
function asTrigger(input: TriggerInput, names: Names): Trigger {
  const id = input.id ?? "";
  switch (input.kind) {
    case "schedule":
      return { id, kind: input.kind, cron: input.cron, timeZone: input.timeZone ?? "UTC", nextAt: null };
    case "event":
      return { id, kind: input.kind, on: input.on, path: input.path ?? null, status: input.status ?? null };
    case "webhook":
      return { id, kind: input.kind, hookId: "", url: "" };
    case "github":
      return { id, kind: input.kind, on: input.on };
    case "plugin": {
      const handle = names.account(input.accountId);
      return { ...input, id, account: handle === null ? null : { id: input.accountId, handle, provider: "", providerName: "", status: "" } };
    }
  }
}

function laneWords({ name, folder, keeperId, inputs }: LaneInput, names: Names): string {
  const team = names.folder(folder);
  return [name, name === team ? null : team, keeperId ? `${names.person(keeperId)} checks it` : null, ...(inputs ?? []).map((input) => `${input.name}: ${input.value}`)].filter(Boolean).join(" · ");
}

function checkerWords(keeper: KeeperInput | null, names: Names): string {
  if (!keeper) return "Nobody";
  const by = keeper.deadline ? ` ${deadlineText({ time: keeper.deadline.time, day: keeper.deadline.day ?? null })}` : "";
  return `${names.person(keeper.userId)}${by}${keeper.backupUserId ? `, else ${names.person(keeper.backupUserId)}` : ""}`;
}

/** The names of a routine's own plugin accounts. */
export const accountsOf = (routine: Pick<Routine, "triggers">): Names["account"] => {
  const handles = new Map(routine.triggers.flatMap((trigger) => (trigger.kind === "plugin" && trigger.account ? [[trigger.accountId, trigger.account.handle] as const] : [])));
  return (id) => handles.get(id) ?? null;
};

/** For someone who writes in the instructions: what becomes of their words, now that somebody else changed them too. */
export function meanwhileWords(what: "other lines" | "same lines", change: Pick<RoutineChange, "by" | "at"> | undefined, now: Date): string {
  const by = change?.by.text ?? "Someone";
  const when = change ? ` ${atTime(change.at, now)}` : "";
  return what === "other lines" ? `${by} changed other lines${when}. Saving keeps both.` : `${by} changed these lines too${when}. Saving puts yours in their place.`;
}

// In a line of its History ---------------------------------------------------------------------

/** Shown in a line of the list, where only a few words have room. */
const SHORT = 32;

/** What a change did, beside who did it: the one setting as it was and as it became, or how many lines. */
export function changeChips(change: Pick<RoutineChange, "before" | "after" | "fields">, names: Names): LineWords[] {
  const { before, after } = change;
  if (before?.instruction !== undefined && after?.instruction !== undefined) {
    if (change.fields.length > 1) return [];
    const hunks = lineHunks(before.instruction, after.instruction);
    const lines = (mark: "removed" | "added") => hunks.flatMap((hunk) => hunk[mark]).flatMap((line) => (line.trim() ? [{ mark, text: line.trim() }] : []));
    const [removed, added] = [lines("removed"), lines("added")];
    const count = Math.max(removed.length, added.length);
    const words = [...removed, ...added];
    return count === 1 && words.every(({ text }) => text.length <= SHORT) ? words : [{ text: count === 1 ? "1 line" : `${count} lines` }];
  }
  const [fact, ...more] = changedFacts(change, names);
  if (!fact || more.length || Math.max(fact.before.length, fact.after.length) > SHORT) return [];
  return [
    { text: fact.before, mark: "removed" },
    { text: fact.after, mark: "added" },
  ];
}
