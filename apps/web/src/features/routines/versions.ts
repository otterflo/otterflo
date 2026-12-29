import { changeEntries } from "@/features/changes/change-entries";
import { lineHunks } from "@/features/changes/line-diff";
import type { ThingChange } from "@/features/changes/thing-history";
import type { TreeState } from "@/lib/tree/tree-state";
import type { Routine, RoutineVersion, UpdateRoutineInput, VersionKind } from "./types";

/*
 * A routine's versions as the lines of its History, which of its instructions were changed last, and
 * what takes a change out again: how it was before, sent back as a change like any other
 * (contracts/routines.md, "Versions"). Plain functions, tested on their own.
 */

/** What one hand did to a routine in one go. */
export interface RoutineChange extends ThingChange {
  /** The newest version in it, as an agent is told of it. */
  version: string;
  kind: VersionKind;
  /** What it changed, by the names a change is sent with, and `webhookSecret`. */
  fields: readonly string[];
  /** Those fields before and after. Null when a folder in them isn't this reader's to see. */
  before: UpdateRoutineInput | null;
  after: UpdateRoutineInput | null;
  /** When it changed what a run writes; null when it didn't. */
  rewroteAt: string | null;
}

/** What its runs write depends on these: what to do, who does it, where, and what becomes of it. */
const WRITES: readonly string[] = ["instruction", "agent", "folder", "action"];

type Side = "before" | "after";

/** A version that sends nothing, a pause or a new webhook secret, has no sides: it is known to change no field. */
const sideOf = (version: Pick<RoutineVersion, Side | "fields">, side: Side): UpdateRoutineInput | null =>
  version[side] ?? (version.fields.every((field) => field === "webhookSecret") ? {} : null);

/** The parts of these are kept one by one: a version names only those that changed. */
const IN_PARTS = ["budget", "limits"] as const;

/** One set of fields laid over another. */
function laidOver(under: UpdateRoutineInput, over: UpdateRoutineInput): UpdateRoutineInput {
  const both = { ...under, ...over };
  for (const field of IN_PARTS) if (under[field] && over[field]) Object.assign(both, { [field]: { ...under[field], ...over[field] } });
  return both;
}

const allOf = (sides: ReadonlyArray<UpdateRoutineInput | null>): UpdateRoutineInput | null =>
  sides.reduce((under, over) => (under && over ? laidOver(under, over) : null), {});

/** Every version as the workspace's History says it, the newest first. */
export function routineChanges(versions: readonly RoutineVersion[], routine: Pick<Routine, "id" | "name" | "folder">, reader: { tree: TreeState; me: string; timeZone?: string }): RoutineChange[] {
  const days = changeEntries(
    {
      since: null,
      changes: [],
      runs: [],
      repoChanges: [],
      routineChanges: versions.map((version) => ({ ...version, id: String(version.version), routine: { id: routine.id, name: routine.name }, teamId: routine.folder.teamId })),
      nextCursor: null,
    },
    reader,
  );
  return days.flatMap(({ entries }) =>
    entries.flatMap((entry): RoutineChange[] => {
      if (entry.kind !== "routine") return [];
      const group = entry.changes as ReadonlyArray<(typeof entry.changes)[number] & Pick<RoutineVersion, Side>>;
      return [
        {
          key: entry.key,
          at: entry.at,
          by: entry.by,
          title: entry.what,
          version: group[0]!.id,
          kind: group[0]!.kind,
          fields: [...new Set(group.flatMap(({ fields }) => fields))],
          before: allOf(group.map((version) => sideOf(version, "before"))),
          after: allOf(group.map((version) => sideOf(version, "after")).reverse()),
          rewroteAt: group.find(({ kind, fields }) => kind === "changed" && fields.some((field) => WRITES.includes(field)))?.at ?? null,
        },
      ];
    }),
  );
}

/**
 * The instructions' lines that were changed last, by their number from 1. Null when something else was
 * changed since, and when the reader wrote them: what they did themselves they know.
 */
export function changedLines(changes: readonly RoutineChange[], instruction: string): { lines: ReadonlySet<number>; change: RoutineChange } | null {
  const change = changes.find(({ kind }) => kind === "changed");
  if (!change || change.by.kind === "you" || change.after?.instruction !== instruction || change.before?.instruction === undefined) return null;
  const lines = lineHunks(change.before.instruction, instruction).flatMap(({ after, added }) => added.flatMap((words, index) => (words.trim() ? [after + index] : [])));
  return lines.length ? { lines: new Set(lines), change } : null;
}

/** The newest change that makes its runs write something else than what one wrote that started at `start`. */
export const rewrittenSince = (changes: readonly RoutineChange[], start: string): RoutineChange | null =>
  changes.find(({ rewroteAt }) => rewroteAt !== null && Date.parse(rewroteAt) > Date.parse(start)) ?? null;

/** The instructions as a change left them: before the next one that touched them, else as they are now. */
export function instructionsAt(change: RoutineChange, changes: readonly RoutineChange[], now: string): string {
  return newerThan(change, changes).flatMap(({ before }) => before?.instruction ?? []).at(-1) ?? now;
}

/** The changes of what it does after this one, the newest first. */
const newerThan = (change: RoutineChange, changes: readonly RoutineChange[]) =>
  changes.slice(0, Math.max(0, changes.findIndex(({ key }) => key === change.key))).filter(({ kind }) => kind === "changed");

/** Fields one by one: `name`, `limits.maxRunsPerDay`. */
function partsOf(input: UpdateRoutineInput): Map<string, unknown> {
  return new Map(
    Object.entries(input).flatMap(([field, value]): Array<[string, unknown]> =>
      (IN_PARTS as readonly string[]).includes(field) && value ? Object.entries(value).map(([part, inPart]) => [`${field}.${part}`, inPart]) : [[field, value]],
    ),
  );
}

function fromParts(parts: ReadonlyMap<string, unknown>): UpdateRoutineInput {
  return [...parts].reduce((input, [name, value]) => {
    const [field, part] = name.split(".") as [string, string | undefined];
    return laidOver(input, { [field]: part ? { [part]: value } : value });
  }, {} as UpdateRoutineInput);
}

/**
 * Takes one change out and leaves everything that came after it, as a change to send: empty when it is
 * out already. Null when nothing can say what that is, because the same thing was changed again since.
 * In the instructions other lines may have been.
 */
export async function withoutChangeInput(change: RoutineChange, changes: readonly RoutineChange[], instruction: string): Promise<UpdateRoutineInput | null> {
  const newer = newerThan(change, changes);
  if (change.kind !== "changed" || !change.before || newer.some(({ before }) => !before)) return null;
  const parts = partsOf(change.before);
  for (const part of parts.keys()) {
    const again = newer.filter(({ before }) => partsOf(before!).has(part));
    if (!again.length) continue;
    if (part !== "instruction" || change.after?.instruction === undefined) return null;
    const text = await textWithout({ before: change.before.instruction!, after: change.after.instruction }, again.map(({ after }) => after?.instruction ?? "").reverse(), instruction);
    if (text === null) return null;
    if (text === instruction) parts.delete(part);
    else parts.set(part, text);
  }
  return fromParts(parts);
}

/** `later`: what the text was after each change since, the oldest first. The last of them is how it is now. */
async function textWithout(change: { before: string; after: string }, later: readonly string[], now: string): Promise<string | null> {
  // It knows pages and designs too, so it isn't loaded with the page.
  const { withoutChange } = await import("@/features/changes/merge-text");
  const texts = later.at(-1) === now ? later.slice(0, -1) : later;
  return withoutChange("text", [{ ...change, later: { texts, isNext: [...texts, now].map(() => true), ask: () => {} } }], now);
}

/** How it was right after a change, as a change to send. Null when that is how it is, or when it can't be known. */
export function backToInput(change: RoutineChange, changes: readonly RoutineChange[]): UpdateRoutineInput | null {
  const back = allOf(newerThan(change, changes).map(({ before }) => before));
  return back && Object.keys(back).length ? back : null;
}
