import { taskFileParts } from "@/features/chats/change-rows";
import { displayName, isTaskFilePath, pageStem } from "@/features/files/display-name";
import { fileKind } from "@/features/files/file-kinds";
import { markerTitle } from "@/features/files/item-titles";
import { documentTitle } from "@/features/home/words";
import { getNode, type TreeState } from "@/lib/tree/tree-state";
import type { ChangedThing, ChangeEntry } from "./change-entries";
import type { HistoryRoutineChange } from "./history-answer";
import type { Happened, Outcome, Thing } from "./what-happened";

/*
 * What a line about a change is called, and what it says under that. In one place, so that a change
 * has the same name on every page.
 */

const HAPPENED: Record<Happened, string> = {
  made: "Added",
  changed: "Changed",
  renamed: "Renamed",
  moved: "Moved",
  earlier: "Went back to an earlier version",
  back: "Back again",
  restored: "Restored",
  deleted: "Deleted",
};

/** What happened, in the one word a tag has room for. */
export const happenedWord = (happened: Happened): string => (happened === "earlier" || happened === "back" ? HAPPENED.restored : HAPPENED[happened]);

/** What was read of a line's file: `useChangePicture` has both. */
export interface EntryRead {
  /** The file's own title (`ownTitle`). */
  title?: string | null;
  /** What changed in it, in a few words (`wordsOfChange`): "2 rows added". */
  changed?: string | null;
}

export interface EntryWords {
  title: string;
  /** The file's or the repo's own name, when the title is another. */
  name: string | null;
  /** What stands under the title, before who did it: the name, or what happened when the title is the name already. */
  facts: string[];
}

/** A line's words. Without `read` those for as long as its file isn't read. */
export function entryWords(entry: ChangeEntry, read: EntryRead = {}): EntryWords {
  if (entry.kind === "repo") return { title: entry.title, name: entry.name, facts: [entry.name] };
  if (entry.kind === "routine") return { title: entry.title, name: null, facts: [entry.what] };
  const [thing] = entry.things;
  if (!thing || entry.things.length > 1) return { title: entry.title, name: null, facts: [HAPPENED[entry.happened]] };

  const title = read.title?.trim() || entry.title;
  const own = isTask(thing) ? (taskFileParts(thing.name)?.key ?? thing.name) : thing.name;
  const name = isOwnName(title, own) ? null : own;
  return { title, name, facts: [name, ...happenedWords(thing, name !== null, read.changed)].filter((fact) => fact !== null) };
}

const isTask = ({ kind, path }: Pick<Thing, "kind" | "path">) => kind === "file" && isTaskFilePath(path);
/** Whether a title says no more than the file's name does. */
export const isOwnName = (title: string, name: string) => [name, pageStem(name)].some((each) => each.trim().toLowerCase() === title.trim().toLowerCase());

function happenedWords({ happened, placed }: ChangedThing, isNamed: boolean, changed: string | null | undefined): Array<string | null> {
  switch (happened) {
    case "changed":
      return [isNamed ? null : changed || HAPPENED.changed, placed];
    case "made":
      return [changed || HAPPENED.made];
    case "renamed":
    case "moved":
      return [placed ?? HAPPENED[happened]];
    default:
      return [HAPPENED[happened]];
  }
}

/** "Renamed", "Moved to Launch". */
export function placedWords({ isMoved, parentId, path }: NonNullable<Outcome["placed"]>, tree: TreeState): string {
  if (!isMoved) return HAPPENED.renamed;
  const folder = parentId ? getNode(tree, parentId) : undefined;
  const name = folder ? displayName(folder, tree) : path.split("/").filter(Boolean).at(-2);
  return name ? `Moved to ${name}` : HAPPENED.moved;
}

/** Whether a thing's text says what it is called. A task, a sheet and code are known by their names. */
export const isTitled = ({ kind, name, path }: Pick<Thing, "kind" | "name" | "path">) => kind === "skill" || (kind === "file" && !isTask({ kind, path }) && fileKind(name) === "markdown");

/**
 * A file's own title, from its text: a page's first heading, a skill's title, a project's name.
 * Null when it has none, and for what is known by its name: a task, a sheet, code.
 */
export function ownTitle(thing: Pick<Thing, "kind" | "name" | "path">, text: string | null | undefined): string | null {
  const { kind, name, path } = thing;
  if (!text || !isTitled(thing)) return null;
  if (kind === "skill") return markerTitle({ name: "SKILL.md", path: `${path}/SKILL.md` }, text);
  return (isPlainMemory(name, path) ? null : markerTitle({ name, path }, text)) ?? (documentTitle("", text) || null);
}

/** A MEMORY.md below a team folder's top, of kind "file": no place keeps its memory there, so it is a page like any other. */
const isPlainMemory = (name: string, path: string) => name.toLowerCase() === "memory.md" && path.split("/").filter(Boolean).length > 2;

// Routines ----------------------------------------------------------------------------------------

const FIELDS: Record<string, string> = {
  instruction: "its instructions",
  triggers: "when it runs",
  name: "its name",
  description: "its description",
  folder: "its folder",
  agent: "its agent",
  mode: "what it may do",
  planFirst: "what it may do",
  budget: "its limits",
  limits: "its limits",
  action: "what it makes",
  lanes: "its lanes",
  keeper: "who checks it",
  webhookSecret: "its webhook's secret",
};

/** Why Otterflo paused one, as the routine's own page says it (features/routines/display.ts). */
const PAUSED: Record<string, string> = {
  failures: "Paused after 3 failed runs in a row",
  owner_left: "Paused because its owner left",
  lost_access: "Paused because its owner can't open its folder anymore",
  plugin_disconnected: "Paused because a plugin it uses was disconnected",
  combined: "Paused: combined into another routine",
};

/** What was done to a routine: "Changed its instructions", "Paused". */
export function routineWords({ kind, reason, fields }: Pick<HistoryRoutineChange, "kind" | "reason" | "fields">): string {
  switch (kind) {
    case "created":
      return "New routine";
    case "paused":
      return (reason && PAUSED[reason]) || "Paused";
    case "resumed":
      return "Turned on";
    case "taken_over":
      return "Taken over";
    case "changed": {
      const [first, second, ...others] = [...new Set(fields.map((field) => FIELDS[field]).filter(Boolean))];
      if (!first) return "Changed its settings";
      if (!second) return `Changed ${first}`;
      return `Changed ${first} and ${others.length > 0 ? `${others.length + 1} more things` : second}`;
    }
  }
}
