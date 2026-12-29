import type { ChatWorkById } from "@/features/chats/chat-work";
import { taskFileParts } from "@/features/chats/change-rows";
import type { NamePart } from "@/features/chats/work-lines";
import type { ActiveRunEntry } from "@/features/runs/api";
import { isStill, leadWaitLine, type RunningRow } from "@/features/runs/running";
import { firstName } from "@/lib/storage/authors";
import { nodeAtPath, type TreeState } from "@/lib/tree/tree-state";
import type { ChatsAtWork } from "./changed";
import type { Place, Places } from "./place";

/*
 * "Working now" on Home, for a person who wants more detail: the agents at work that they may open,
 * from the same list as the button in the workspace row (features/runs), with the branch and the
 * team folder each works in. Plain TypeScript, so its order and its words are tested without a page.
 */

export interface WorkRow {
  run: RunningRow;
  /** The branch its chat works on, only for a repository's work. */
  branch: string | null;
  place: Place | null;
}

/** What tells where an agent works: what its chat is about, the files, and the routines that run. */
export interface WorkFacts {
  chats: ChatWorkById;
  tree: TreeState;
  places: Places;
  /** A routine's team, by the routine. */
  routines: ReadonlyMap<string, string | null>;
}

/** The rows: the reader's own first, and the one longest at it before the others. */
export function workRows(running: readonly RunningRow[], me: string, facts: WorkFacts): WorkRow[] {
  const started = (run: RunningRow) => Date.parse(run.startedAt) || Number.MAX_SAFE_INTEGER;
  return [...running]
    .sort((a, b) => Number(b.startedBy.userId === me) - Number(a.startedBy.userId === me) || started(a) - started(b) || a.id.localeCompare(b.id))
    .map((run) => {
      const about = run.target.chatId ? facts.chats[run.target.chatId]?.about : null;
      return { run, branch: about?.kind === "repo" ? about.branch : null, place: placeOfRun(run, facts) };
    });
}

function placeOfRun({ target }: RunningRow, { chats, tree, places, routines }: WorkFacts): Place | null {
  const about = target.chatId ? chats[target.chatId]?.about : null;
  // A file without a team is in the reader's own Private.
  if (about) return about.teamId ? places.ofTeam(about.teamId) : about.kind === "file" ? { kind: "private" } : null;
  if (target.taskId) return places.ofRoot(taskRoot(tree, target.taskId));
  if (target.path) return places.ofRoot(nodeAtPath(tree, target.path)?.rootId);
  return target.routineId ? places.ofTeam(routines.get(target.routineId)) : null;
}

/** The team folder that holds a task, by its file's name (`MKT-12 Draft the emails.md`): a team can get another key, and its tasks keep theirs. */
function taskRoot(tree: TreeState, taskId: string): string | null {
  for (const node of tree.nodes.values()) {
    if (node.kind === "file" && node.name.startsWith(taskId) && taskFileParts(node.name)?.key === taskId) return node.rootId;
  }
  return null;
}

/**
 * What a row says under its title: the question that waits for the reader, for whom else it waits, or
 * what the agent does now, in the words the list of agents at work has. Null before its first step.
 */
export function workNote(run: RunningRow, me: string): string | readonly NamePart[] | null {
  if (run.waiting) return run.waiting.label;
  const agents = leadWaitLine(run);
  if (agents) return agents;
  // An agent asks the person it works for, and nobody else.
  if (run.status === "waiting_approval") return `Waiting for ${(run.startedBy.userId !== me && firstName(run.startedBy.name)) || "an answer"}`;
  if (run.status === "queued") return "Queued";
  return run.stepParts ?? run.step;
}

/** Since when a row's clock runs; null for a lead that waits for the agents it started, whose clock stands. */
export const clockFrom = (run: RunningRow): string | null => (run.status === "waiting_helpers" ? null : run.startedAt || null);

/** The chats an agent works in right now, and those that wait for the reader. One that waits for someone else, or for its turn, isn't among them. */
export function chatsAtWork(entries: readonly ActiveRunEntry[]): ChatsAtWork {
  const chats: Record<string, "working" | "waiting"> = {};
  for (const { target, status, waiting, helpers } of entries) {
    if (!target.chatId || chats[target.chatId] === "waiting") continue;
    if (waiting) chats[target.chatId] = "waiting";
    else if (!isStill({ status, waiting, agents: helpers })) chats[target.chatId] = "working";
  }
  return chats;
}
