import { designDisplayName, isLegacyDesignName } from "@otterflo/design";
import { taskFileParts } from "@/features/chats/change-rows";
import { displayName, isTaskFilePath, isTasksFolderPath } from "@/features/files/display-name";
import type { HomeChange, HomeRun } from "@/features/files/home/api";
import { homeFileOf, isHiddenPath } from "@/features/files/home/group";
import { markerTitle } from "@/features/files/item-titles";
import { BUILT_IN_AGENT_ID } from "@/lib/agents/agents";
import { firstName } from "@/lib/storage/authors";
import type { AgentRef } from "@/lib/storage/types";
import { ancestorsOf, getNode, nodeAtPath, pathOf, type TreeState } from "@/lib/tree/tree-state";
import type { Change } from "./change";
import { fromLog } from "./change-log";
import { placedWords, routineWords } from "./entry-words";
import type { HistoryAnswer, HistoryRepoChange, HistoryRoutineChange, HistoryRun } from "./history-answer";
import type { Pictured } from "./picture-of";
import { whatHappened, type Happened, type Step, type Thing } from "./what-happened";

export type { Happened };

/*
 * What changed, as the lines of a list. History's go by day; Home's are one list since the reader's
 * last visit (`joined`). Both ask here, so a change is the same line on both. Plain functions over an
 * answer and the workspace's files; `entryWords` (./entry-words.ts) says what a line is called.
 *
 * - A person: one line for each thing, until they pause for more than half an hour, or `joined` until
 *   someone else changes it.
 * - A run of an agent: one line for each thing, and one for all of them from four things on. What an
 *   agent does outside a run, and Otterflo by itself, goes by its pauses.
 * - Files one person adds to a folder, moves there or deletes from it in one go: one line from three on.
 * - Files of a design or a skill are that design or skill. What came and went in one go isn't shown,
 *   nor what Otterflo draws by itself.
 * - Work in a repo: one line for each branch, and for each day.
 */

/** Longer than this between two changes, and they are two lines. */
const PAUSE_MS = 30 * 60_000;
/** From this many things on, a run is one line that opens. */
const RUN_TOGETHER = 4;
/** From this many files on, what one person did to them in one go is one line. */
const GO_TOGETHER = 3;

// What goes in ------------------------------------------------------------------------------------

/** Home's answer (contracts/product-api.md, "Files Home"), as far as lines go. An older server leaves out the optional parts. */
export interface HomeAnswer {
  since: string | null;
  changes: readonly HomeChange[];
  runs: ReadonlyArray<HomeRun & { lines?: RunLines }>;
  /** One for each branch with new work, as the whole branch is now. */
  repoChanges?: ReadonlyArray<Omit<HistoryRepoChange, "branchId" | "runId" | "turn" | "routine" | "pushed" | "undo">>;
}

type RunLines = ReadonlyArray<{ nodeId: string; added: number | null; removed: number | null }>;

export interface EntryOptions {
  /** The workspace's files. Wait until they are loaded: what a change is about is read from them. */
  tree: TreeState;
  /** The reader's id: they are "You". */
  me: string;
  /** Whose days these are. This computer's time zone when left out. */
  timeZone?: string;
  /**
   * One list instead of days, as Home has it: all in one `ChangeDay` without a `day`. A line goes on
   * after midnight and after a pause for as long as nobody else changes the thing. And each thing is
   * told as it is now: of a deleted one only that, and nothing of one that came and went.
   */
  joined?: boolean;
}

// What comes out ----------------------------------------------------------------------------------

export interface EntryBy {
  kind: "you" | "person" | "agent" | "routine";
  /** "You", "Riley Moore", "Otterflo, for you", "Otterflo, for Riley", "Weekly bug digest". */
  text: string;
  /** Who did it, or whom an agent did it for. Null for what Otterflo does by itself. */
  userId: string | null;
  name: string;
  agent: AgentRef | null;
  routine: { id: string; name: string } | null;
}

/** One thing in a line: a file, a design or a skill as one, or a folder. */
export interface ChangedThing extends Thing {
  happened: Happened;
  /** "Renamed" or "Moved to Launch", when that was a part of it. */
  placed: string | null;
  startedAt: string;
  at: string;
  /** What there is to see of it, the newest first, each by one hand with nobody in between. */
  changes: Pictured[];
  /** What `undo` takes. Empty when there is nothing to undo, or nobody can. */
  undo: Change[];
}

interface Entry {
  /** Stays while the line goes on. */
  key: string;
  startedAt: string;
  /** Its newest change: the time a line shows, and its day. */
  at: string;
  by: EntryBy;
  /** What it is called before anything is read: see `entryWords`. */
  title: string;
}

/** The run behind a line. Its chat and its task only when they are the reader's own. */
export type EntryRun = Pick<HistoryRun, "id" | "status" | "agent" | "chatId" | "taskId" | "finishedAt"> &
  Partial<Pick<HistoryRun, "kind" | "routine">> &
  Pick<HomeRun, "person"> &
  Partial<Pick<HomeRun, "state">>;

export interface FilesEntry extends Entry {
  kind: "files";
  /** What happened to all of them, or "changed". */
  happened: Happened;
  /** The newest first. Nearly always one. */
  things: ChangedThing[];
  /** The folder that holds all of several things. Null for one, and when no folder does. */
  folder: { id: string | null; name: string; path: string } | null;
  /** The team folder, or Private. Null when they are in several. */
  rootId: string | null;
  run: EntryRun | null;
  /** The lines it added and removed, where the answer counts them: on Home, for a run. */
  lines: { added: number | null; removed: number | null } | null;
  undo: Change[];
}

export interface RepoEntry
  extends Entry,
    Pick<HistoryRepoChange, "branchId" | "mountId" | "repo" | "name" | "path" | "teamId" | "nodeId" | "branch" | "chatId" | "pullRequest" | "added" | "removed" | "files" | "commits"> {
  kind: "repo";
  /**
   * What agents did that day, turn by turn, the newest first: each is undone by itself, by `runId`,
   * `turn` and `mountId`. With several, the line has no numbers of its own: a line changed twice
   * would count twice. Empty from Home, whose numbers are the whole branch's.
   */
  turns: HistoryRepoChange[];
  /** All of it was undone. */
  undone: boolean;
}

export interface RoutineEntry extends Entry, Pick<HistoryRoutineChange, "routine" | "teamId" | "before" | "after"> {
  kind: "routine";
  /** "Changed its instructions", "Paused". */
  what: string;
  /** The newest first. */
  changes: HistoryRoutineChange[];
}

export type ChangeEntry = FilesEntry | RepoEntry | RoutineEntry;

export interface ChangeDay {
  /** "2026-12-26" on the reader's calendar. Empty for a list that isn't split by day. */
  day: string;
  /** Its newest time, for the day's name. */
  at: string;
  /** The newest first. */
  entries: ChangeEntry[];
}

interface Context {
  tree: TreeState;
  me: string;
  joined: boolean;
  dayOf: (iso: string) => string;
  runs: ReadonlyMap<string, EntryRun & { lines?: RunLines }>;
}

/** A line, and its place among those of the same moment. */
interface Placed {
  entry: ChangeEntry;
  order: number;
}

/** The lines of an answer, by day, the newest first. The last day may go on in the next page. */
export function changeEntries(answer: HistoryAnswer | HomeAnswer, { tree, me, timeZone, joined = false }: EntryOptions): ChangeDay[] {
  const context: Context = { tree, me, joined, dayOf: joined ? () => "" : calendar(timeZone), runs: new Map(answer.runs.map((run) => [run.id, run])) };
  const isHistory = "nextCursor" in answer;
  const changes = isHistory ? answer.changes : fromLog(answer.changes, tree);
  const lines = [
    ...filesEntries(changes.map((change) => ({ ...change, mediaType: change.mediaType?.split(";")[0]?.trim() ?? null, order: Number(change.id) })), context),
    ...(isHistory
      ? [...repoEntries(answer.repoChanges, context), ...routineEntries(answer.routineChanges, context)]
      : (answer.repoChanges ?? []).map((branch) => repoEntry({ ...branch, branchId: branch.id, routine: null }, [], context))),
  ];
  lines.sort((a, b) => timeOf(b.entry.at) - timeOf(a.entry.at) || b.order - a.order || (a.entry.key < b.entry.key ? -1 : 1));

  const days = new Map<string, ChangeDay>();
  for (const { entry } of lines) {
    const day = context.dayOf(entry.at);
    const found = days.get(day);
    if (found) found.entries.push(entry);
    else days.set(day, { day, at: entry.at, entries: [entry] });
  }
  return [...days.values()];
}

/**
 * The key of the line that stands right under "You last looked on Friday at 6:35 PM": the first one
 * from before `since`. Null on a first visit, when nothing is newer, and when nothing older is there
 * (yet).
 */
export function visitLine(days: readonly ChangeDay[], since: string | null): string | null {
  if (since === null) return null;
  const entries = days.flatMap((day) => day.entries);
  const first = entries.findIndex(({ at }) => timeOf(at) <= timeOf(since));
  return first > 0 ? entries[first]!.key : null;
}

const timeOf = (iso: string) => Date.parse(iso) || 0;

/** The day a moment falls on, as "2026-12-26". */
function calendar(timeZone: string | undefined): (iso: string) => string {
  const format = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  return (iso) => {
    const parts = new Map(format.formatToParts(timeOf(iso)).map(({ type, value }) => [type, value]));
    return `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`;
  };
}

/** Lists by key, in the order the keys came. */
function groupBy<T>(items: Iterable<T>, keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

// Who ---------------------------------------------------------------------------------------------

/** Otterflo writes by itself under names of its own (`otterflo-projects-mover`). */
const isOtterflo = (userId: string) => userId.startsWith("otterflo");

/** Who did something, as every list of changes says it. `me` is the reader's id. */
export function byOf(person: { userId: string | null; name: string } | null, agent: AgentRef | null, routine: EntryBy["routine"], me: string): EntryBy {
  if (!person || (!agent && person.userId !== null && isOtterflo(person.userId))) {
    const otterflo = agent ?? { id: BUILT_IN_AGENT_ID, name: "Otterflo" };
    return { kind: "agent", text: otterflo.name, userId: null, name: otterflo.name, agent: otterflo, routine: null };
  }
  const { userId, name } = person;
  if (routine) return { kind: "routine", text: routine.name, userId, name, agent, routine };
  if (!agent) return userId === me ? { kind: "you", text: "You", userId, name, agent, routine } : { kind: "person", text: name.trim() || "Someone", userId, name, agent, routine };
  const whom = userId === me ? "you" : firstName(name).trim();
  return { kind: "agent", text: whom ? `${agent.name}, for ${whom}` : agent.name, userId, name, agent, routine };
}

const OTTERFLO = "otterflo";
/** Whose work it is: a run's, else a person's or an agent's for them. */
const actorOf = ({ by }: Step) => (by.agent && by.runId ? `run:${by.runId}` : isOtterflo(by.userId) && !by.agent ? OTTERFLO : `${by.userId}:${by.agent?.id ?? ""}`);
const runIdOf = ({ by }: Step) => (by.agent ? by.runId : null);

// Files and folders -------------------------------------------------------------------------------

/** What one actor did to one thing in one go. */
interface Go {
  actor: string;
  runId: string | null;
  day: string;
  thing: Thing;
  /** The newest first. */
  steps: Step[];
  startedAt: string;
  at: string;
}

interface DoneTo extends Go {
  done: ChangedThing;
}

function filesEntries(all: Step[], context: Context): Placed[] {
  all.sort((a, b) => b.order - a.order);
  const things = new Map(all.map((step) => [step, thingOf(step, context.tree)]));
  const steps = context.joined ? asItIsNow(all, things, context) : all;
  const actors = new Map<string, Set<string>>();
  for (const step of steps) actors.set(step.nodeId, (actors.get(step.nodeId) ?? new Set()).add(actorOf(step)));
  const isAlone = ({ nodeId }: Step) => actors.get(nodeId)!.size === 1;

  const goes = goesOf(steps, things, context);
  // Made and deleted in one go, or in one run: nobody ever had it.
  const byRun = groupBy(goes.filter(({ runId }) => runId !== null), ({ actor }) => actor);
  const passed = new Set<Step>();
  for (const scope of [...byRun.values(), ...goes.filter(({ runId }) => runId === null).map((go) => [go])]) {
    for (const file of groupBy(scope.flatMap((go) => go.steps).sort((a, b) => b.order - a.order), ({ nodeId }) => nodeId).values()) {
      if (file[0]!.kind === "delete" && file[0]!.gone && file.some(({ kind }) => kind === "create") && isAlone(file[0]!)) for (const step of file) passed.add(step);
    }
  }

  const made: DoneTo[] = [];
  const shown: DoneTo[] = [];
  for (const go of goes) {
    const left = go.steps.filter((step) => !passed.has(step));
    if (left.length === 0) continue;
    const { placed, ...outcome } = whatHappened(go.thing, left);
    const done: DoneTo = { ...go, steps: left, done: { ...go.thing, ...outcome, placed: placed && placedWords(placed, context.tree), startedAt: go.startedAt, at: go.at } };
    // An empty folder says nothing. What is put in it does.
    (go.thing.kind === "folder" && outcome.happened === "made" ? made : shown).push(done);
  }
  return together(shown).map((group) => filesEntry(group, made, context));
}

/** Without what doesn't count anymore: of what is gone only that is left, unless it was new, and what was brought back never left. */
function asItIsNow(steps: readonly Step[], things: ReadonlyMap<Step, Thing | null>, context: Context): Step[] {
  const files = groupBy(steps, ({ nodeId }) => nodeId);
  const goes = new Map(goesOf(steps, things, context).flatMap((go) => go.steps.map((step) => [step, go] as const)));
  return steps.filter((step) => {
    const thing = things.get(step);
    // A file of a design or a skill changes that, also when it goes.
    if (thing?.nodeId !== step.nodeId) return true;
    const own = files.get(step.nodeId)!;
    if (thing.gone) return step.kind === "delete" && step === own[0] && !own.some(({ kind }) => kind === "create");
    if (step.kind !== "delete") return true;
    // Deleted and brought back in one go cancel each other out, and leave nothing to undo.
    const next = own[own.indexOf(step) - 1];
    return next?.kind === "restore" && goes.get(next) === goes.get(step);
  });
}

function goesOf(steps: readonly Step[], things: ReadonlyMap<Step, Thing | null>, { joined, dayOf }: Context): Go[] {
  const goes: Go[] = [];
  const last = new Map<string, Go>();
  /** Whose turn it was with each thing, going back in time. */
  const turn = new Map<string, Go>();
  const making = makingOf(steps, things);
  for (const step of steps) {
    const thing = things.get(step);
    if (!thing) continue;
    const [actor, day] = [actorOf(step), dayOf(step.at)];
    const key = `${actor}|${day}|${thing.nodeId}`;
    const go = last.get(key);
    // What they changed after somebody else did is a line of its own: undoing it must not take away the whole thing.
    const isApart = go?.runId === null && making.has(step) && !making.has(go.steps.at(-1)!) && go.steps[0]!.kind !== "delete";
    if (go && !isApart && (go.runId !== null || apart(go, step) <= PAUSE_MS || (joined && turn.get(thing.nodeId) === go))) {
      turn.set(thing.nodeId, go);
      go.steps.push(step);
      if (timeOf(step.startedAt) < timeOf(go.startedAt)) go.startedAt = step.startedAt;
      if (timeOf(step.at) > timeOf(go.at)) go.at = step.at;
      continue;
    }
    const next: Go = { actor, runId: runIdOf(step), day, thing, steps: [step], startedAt: step.startedAt, at: step.at };
    last.set(key, next);
    turn.set(thing.nodeId, next);
    goes.push(next);
  }
  return goes;
}

/** The steps that made a thing: its first one, and what the same hand did to it before anybody else. */
function makingOf(steps: readonly Step[], things: ReadonlyMap<Step, Thing | null>): Set<Step> {
  const making = new Set<Step>();
  /** Who is still making each thing. */
  const makers = new Map<string, string>();
  for (const step of [...steps].reverse()) {
    const nodeId = things.get(step)?.nodeId;
    if (nodeId === undefined) continue;
    if (step.kind === "create" && step.nodeId === nodeId) makers.set(nodeId, actorOf(step));
    if (makers.get(nodeId) === actorOf(step)) making.add(step);
    else makers.delete(nodeId);
  }
  return making;
}

/** The time between two stretches of work, 0 when one begins in the other. */
const apart = (a: Pick<Go, "startedAt" | "at">, b: Pick<Go, "startedAt" | "at">) => Math.max(timeOf(a.startedAt) - timeOf(b.at), timeOf(b.startedAt) - timeOf(a.at), 0);

const orderOf = (go: DoneTo) => go.steps[0]!.order;
const parentPath = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";

/** Which of them are one line: a run's when they are many, and what one person did to many files of one folder in one go. */
function together(goes: readonly DoneTo[]): DoneTo[][] {
  const lines: DoneTo[][] = [];
  const inOneGo = new Set<Happened>(["made", "moved", "deleted", "back"]);
  // An agent in no run, as one a person connected, and Otterflo by itself go by their pauses.
  const isAgents = (go: DoneTo) => go.steps[0]!.by.agent !== null || go.actor === OTTERFLO;
  const isAlone = (go: DoneTo) => !isAgents(go) && !inOneGo.has(go.done.happened);
  for (const [key, group] of groupBy(goes, (go) => (isAlone(go) ? "" : isAgents(go) ? `${go.actor}|${go.day}` : `${go.actor}|${go.day}|${go.done.happened}|${parentPath(go.thing.path)}`))) {
    if (key === "") {
      lines.push(...group.map((go) => [go]));
      continue;
    }
    const most = isAgents(group[0]!) ? RUN_TOGETHER : GO_TOGETHER;
    const sorted = [...group].sort((a, b) => timeOf(b.at) - timeOf(a.at) || orderOf(b) - orderOf(a));
    let part: DoneTo[] = [];
    const close = () => lines.push(...(part.length >= most ? [part] : part.map((go) => [go])));
    for (const go of sorted) {
      if (part.length > 0 && go.runId === null && apart(part.at(-1)!, go) > PAUSE_MS) {
        close();
        part = [];
      }
      part.push(go);
    }
    close();
  }
  return lines;
}

function filesEntry(group: DoneTo[], madeFolders: readonly DoneTo[], { tree, me, runs }: Context): Placed {
  const [newest] = group;
  const { actor, runId, day, thing } = newest!;
  const run = runId ? (runs.get(runId) ?? null) : null;
  const [step] = newest!.steps;
  const things = group.map(({ done }) => done);
  const folder = things.length > 1 ? folderOfAll(things, tree) : null;
  const oldest = group.flatMap(({ steps }) => steps).reduce((first, each) => (Number(each.firstId) < Number(first.firstId) ? each : first));
  const kinds = new Set(things.map(({ happened }) => happened));
  const at = group.reduce((latest, go) => (timeOf(go.at) > timeOf(latest) ? go.at : latest), newest!.at);
  const { lines: _lines, ...known } = run ?? {};
  return {
    order: Math.max(...group.map(orderOf)),
    entry: {
      kind: "files",
      key: runId ? [actor, day, ...(things.length > 1 ? [] : [thing.nodeId])].join(":") : [...(things.length > 1 ? ["together", actor] : [actor, thing.nodeId]), oldest.firstId].join(":"),
      startedAt: group.reduce((first, go) => (timeOf(go.startedAt) < timeOf(first) ? go.startedAt : first), newest!.startedAt),
      at,
      by: byOf(step!.by, step!.by.agent, run?.routine ?? null, me),
      title: things.length > 1 ? titleOfAll(things, folder, tree) : titleOf(thing),
      happened: kinds.size === 1 ? things[0]!.happened : "changed",
      things,
      folder,
      rootId: things.every(({ rootId }) => rootId === thing.rootId) ? thing.rootId : null,
      run: run ? (known as EntryRun) : null,
      lines: linesOf(group, run?.lines),
      undo: things.length > 1 ? undoOfAll(group, madeFolders, tree) : things[0]!.undo,
    },
  };
}

/** What Undo takes for several things: what was made in a folder goes with the folder, when that was made for it. */
function undoOfAll(group: readonly DoneTo[], madeFolders: readonly DoneTo[], tree: TreeState): Change[] {
  const holders = new Set(group.flatMap(({ thing }) => ancestorsOf(tree, thing.nodeId).map(({ id }) => id)));
  const [newest] = group;
  const folders = madeFolders.filter((go) => go.actor === newest!.actor && holders.has(go.thing.nodeId) && (go.runId !== null || group.some((each) => apart(each, go) <= PAUSE_MS)));
  const all = [...group, ...folders].flatMap(({ steps, done }) => done.undo.map((change) => ({ change, order: steps.find(({ nodeId }) => nodeId === change.nodeId)?.order ?? 0 })));
  return all.sort((a, b) => b.order - a.order).map(({ change }) => change);
}

/** What a run's files gained and lost, as the answer counted them. */
function linesOf(group: readonly DoneTo[], lines: RunLines | undefined): FilesEntry["lines"] {
  const nodes = new Set(group.flatMap(({ steps }) => steps.map(({ nodeId }) => nodeId)));
  const counted = (lines ?? []).filter(({ nodeId, added, removed }) => nodes.has(nodeId) && (added !== null || removed !== null));
  const total = (side: "added" | "removed") => counted.reduce<number | null>((sum, each) => (each[side] === null ? sum : (sum ?? 0) + each[side]), null);
  return counted.length > 0 ? { added: total("added"), removed: total("removed") } : null;
}

// What it is about --------------------------------------------------------------------------------

const DRAWN = /^(?:index\.html|preview\.png)$/i;
const NONE: ReadonlySet<string> = new Set();

/** What a change is about. Null for what nobody made, and for what is hidden. */
function thingOf(step: Step, tree: TreeState): Thing | null {
  const node = getNode(tree, step.nodeId);
  if (node?.parentId === null) return null;
  const file = homeFileOf(tree, step, step.gone ? new Set([step.nodeId]) : NONE);
  if (file) {
    const folder = node ? node.parentId : (nodeAtPath(tree, parentPath(step.path))?.id ?? null);
    return file.kind === "design" && folder === file.nodeId && DRAWN.test(step.name) ? null : file;
  }
  const path = node ? (pathOf(tree, node.id) ?? node.path) : step.path;
  if (isHiddenPath(path)) return null;
  const about = { nodeId: step.nodeId, path, rootId: node?.rootId ?? step.rootId, mediaType: step.mediaType, gone: !node && step.gone };
  if (step.nodeKind === "folder") {
    const isDesign = isLegacyDesignName(step.name) && !node;
    const name = node ? displayName(node, tree) : isDesign ? designDisplayName(step.name) : step.name;
    return { ...about, name, title: name, kind: isDesign ? "design" : "folder" };
  }
  // The answer knows it, and the files here don't yet.
  return { ...about, name: step.name, title: markerTitle({ name: step.name, path }) ?? step.name, kind: "file" };
}

/** A task by its title, anything else by its own name until it is read. */
const titleOf = ({ kind, name, path, title }: Thing) => (kind === "file" && isTaskFilePath(path) ? (taskFileParts(name)?.title ?? title) : title);

function folderOfAll(things: readonly Thing[], tree: TreeState): FilesEntry["folder"] {
  const [first = [], ...others] = things.map(({ path }) => parentPath(path).split("/").filter(Boolean));
  const end = first.findIndex((name, index) => others.some((folders) => folders[index] !== name));
  const shared = end === -1 ? first : first.slice(0, end);
  if (shared.length === 0) return null;
  const path = `/${shared.join("/")}`;
  const node = nodeAtPath(tree, path);
  return { id: node?.id ?? null, name: node ? displayName(node, tree) : shared.at(-1)!, path };
}

/** "7 files in Launch", "4 tasks". The team folder itself stands beside the line. */
function titleOfAll(things: readonly Thing[], folder: FilesEntry["folder"], tree: TreeState): string {
  const nouns = new Set(things.map((thing) => (thing.kind === "file" && isTaskFilePath(thing.path) ? "tasks" : thing.kind === "design" || thing.kind === "skill" || thing.kind === "folder" ? `${thing.kind}s` : "files")));
  const noun = nouns.size === 1 ? [...nouns][0] : nouns.has("folders") ? "files and folders" : "files";
  // Tasks are in what their folder is in.
  const path = folder && isTasksFolderPath(folder.path) ? parentPath(folder.path) : folder?.path;
  const node = path ? nodeAtPath(tree, path) : undefined;
  const isTeam = !path || path.split("/").filter(Boolean).length < 2;
  return `${things.length.toLocaleString("en-US")} ${noun}${isTeam ? "" : ` in ${node ? displayName(node, tree) : path.slice(path.lastIndexOf("/") + 1)}`}`;
}

// Repos -------------------------------------------------------------------------------------------

function repoEntries(turns: readonly HistoryRepoChange[], context: Context): Placed[] {
  const sorted = [...turns].sort((a, b) => timeOf(b.at) - timeOf(a.at));
  return [...groupBy(sorted, ({ branchId, at }) => `${branchId}|${context.dayOf(at)}`).values()].map((group) => {
    const [newest] = group;
    const entry = repoEntry(newest!, group, context);
    return group.length === 1 ? entry : { ...entry, entry: { ...entry.entry, added: null, removed: null, files: null, commits: null } };
  });
}

function repoEntry(newest: Omit<HistoryRepoChange, "runId" | "turn" | "pushed" | "undo">, turns: HistoryRepoChange[], { me, dayOf }: Context): { entry: RepoEntry; order: number } {
  const { branchId, mountId, repo, name, path, teamId, nodeId, branch, chatId, pullRequest, added, removed, files, commits, title, at } = newest;
  return {
    order: 0,
    entry: {
      kind: "repo",
      key: `repo:${branchId}:${dayOf(at)}`,
      startedAt: turns.at(-1)?.at ?? at,
      at,
      by: byOf(newest.person, newest.agent, newest.routine, me),
      title,
      ...{ branchId, mountId, repo, name, path, teamId, nodeId, branch, chatId, pullRequest, added, removed, files, commits },
      turns,
      undone: turns.length > 0 && turns.every(({ undo }) => undo === "done"),
    },
  };
}

// Routines ----------------------------------------------------------------------------------------

function routineEntries(changes: readonly HistoryRoutineChange[], { me, joined, dayOf }: Context): Placed[] {
  const groups: HistoryRoutineChange[][] = [];
  const last = new Map<string, HistoryRoutineChange[]>();
  const handOf = ({ by, agent, runId }: HistoryRoutineChange) => `${by?.userId ?? ""}|${agent?.id ?? ""}|${runId ?? ""}`;
  for (const change of [...changes].sort((a, b) => timeOf(b.at) - timeOf(a.at))) {
    const group = last.get(change.routine.id);
    const newer = group?.at(-1);
    const isMore = newer?.kind === "changed" && change.kind === "changed" && handOf(newer) === handOf(change) && (joined || timeOf(newer.at) - timeOf(change.at) <= PAUSE_MS) && dayOf(newer.at) === dayOf(change.at);
    if (group && isMore) {
      group.push(change);
      continue;
    }
    const next = [change];
    last.set(change.routine.id, next);
    groups.push(next);
  }
  return groups.map((group) => {
    const [newest, oldest] = [group[0]!, group.at(-1)!];
    const fields = [...new Set(group.flatMap((change) => change.fields))];
    // The fields as they were before the first of them, and after the last.
    const before = group.reduce<object | null>((all, change) => (change.before ? { ...all, ...change.before } : all), null);
    const after = group.reduceRight<object | null>((all, change) => (change.after ? { ...all, ...change.after } : all), null);
    return {
      order: 0,
      entry: {
        kind: "routine",
        key: `routine:${newest.routine.id}:${oldest.id}`,
        startedAt: oldest.at,
        at: newest.at,
        by: byOf(newest.by, newest.agent, null, me),
        title: newest.routine.name,
        routine: newest.routine,
        teamId: newest.teamId,
        what: routineWords({ ...newest, fields }),
        changes: group,
        before,
        after,
      },
    };
  });
}
