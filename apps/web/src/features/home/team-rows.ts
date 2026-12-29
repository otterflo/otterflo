import type { CodeChange, RowState } from "@/features/code/list";
import { placeOfRow, type Places } from "@/features/files/home/place";
import type { ChangedRow } from "@/features/files/home/changed";
import type { TeamPlugin } from "@/features/plugins/types";
import { standing } from "@/features/routines/display";
import { describeTrigger } from "@/features/routines/triggers";
import type { Routine } from "@/features/routines/types";
import type { RunningRow } from "@/features/runs/running";
import { countText, isOpenTask, leftOut } from "@/features/tasks/counts";
import { waitsForReader, type TaskReader } from "@/features/tasks/task-display";
import type { TaskSummary } from "@/features/tasks/types";

/*
 * What a team folder's page says of each app that has something of it: what is open there, or its
 * newest thing, and what waits for the reader. Null: nothing of this team, so no row. Plain TypeScript
 * over what the apps' own lists are made of, so a number here is the one their page shows.
 */

export interface AppRow {
  text: string;
  /** How many of its things wait for the reader. */
  waits: number;
}

/** "1 waits for you", "3 wait for you"; null for none. */
export const waitsText = (count: number): string | null => (count > 0 ? `${count.toLocaleString("en-US")} ${count === 1 ? "waits" : "wait"} for you` : null);

/** "Exports email header", "acme-app and 2 more". */
const andMore = (first: string, count: number, before = " "): string => (count > 1 ? `${first}${before}and ${(count - 1).toLocaleString("en-US")} more` : first);

/** What starts a routine, as it reads in the middle of a line: "Mondays", but "when a webhook calls". */
const inLine = (when: string): string => when.replace(/^(When|Every|On|At|After|Weekdays|Daily)\b/, (word) => word.toLowerCase());

export function tasksRow(tasks: readonly TaskSummary[], teamId: string, reader: TaskReader): AppRow | null {
  const own = tasks.filter((task) => task.teamId === teamId && task.id);
  if (own.length === 0) return null;
  const open = own.filter(isOpenTask).length;
  return { text: open > 0 ? `${countText(open, leftOut(tasks).open)} open` : "All done", waits: own.filter((task) => waitsForReader(task, reader)).length };
}

/** `designs` newest first. */
export function designsRow(designs: readonly { node: { rootId: string }; stem: string }[], rootId: string): AppRow | null {
  const newest = designs.find(({ node }) => node.rootId === rootId);
  return newest ? { text: newest.stem, waits: 0 } : null;
}

/** `open` is how many changes are open in its repositories ("3", "50+"), null for none or not known. */
export function codeRow(repos: readonly { id: string; name: string }[], open: string | null, changes: readonly CodeChange[], state: (change: CodeChange) => RowState | null): AppRow | null {
  const [first] = repos;
  if (!first) return null;
  const waits = changes.filter((change) => repos.some(({ id }) => id === change.mountId) && state(change) === "asks").length;
  return { text: open ? `${open} open ${open === "1" ? "change" : "changes"}` : andMore(first.name, repos.length), waits };
}

/** The routine that waits for the reader, else one that is on: "Check in with quiet customers, Mondays". */
export function routinesRow(routines: readonly Routine[], teamId: string, readerId: string, runs: ReadonlyMap<string, RunningRow>): AppRow | null {
  const own = routines.filter((routine) => routine.folder.teamId === teamId);
  if (own.length === 0) return null;
  const waiting = own.filter((routine) => routine.owner.userId === readerId && standing(routine, runs.get(routine.id)).kind === "waiting");
  const on = own.filter((routine) => routine.state !== "paused").sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const named = waiting[0] ?? on[0];
  if (!named) return { text: `${own.length.toLocaleString("en-US")} paused`, waits: 0 };
  const [trigger] = named.triggers;
  return { text: trigger ? andMore(`${named.name}, ${inLine(describeTrigger(trigger, { short: true }))}`, on.length, ", ") : andMore(named.name, on.length), waits: waiting.length };
}

/** What agents in the team folder can use. */
export const usablePlugins = <Plugin extends Pick<TeamPlugin, "available">>(plugins: readonly Plugin[]): Plugin[] => plugins.filter(({ available }) => available);

/** What changed in this team folder, of what changed anywhere. */
export const rowsOfTeam = (rows: readonly ChangedRow[], places: Places, teamId: string): ChangedRow[] =>
  rows.filter((row) => {
    const place = placeOfRow(row, places);
    return place?.kind === "team" && place.team.id === teamId;
  });

/** A folder's newest change, by whoever made it; null in an empty one. Hidden files don't count. */
export function newestIn<Node extends { rootId: string; parentId: string | null; kind: string; name: string; updatedAt: string }>(nodes: Iterable<Node>, rootId: string): Node | null {
  let newest: Node | null = null;
  for (const node of nodes) {
    if (node.rootId !== rootId || node.parentId === null || node.kind !== "file" || node.name.startsWith(".")) continue;
    if (!newest || Date.parse(node.updatedAt) > Date.parse(newest.updatedAt)) newest = node;
  }
  return newest;
}
