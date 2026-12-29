import { taskFileParts } from "@/features/chats/change-rows";
import type { ChangedThing, ChangeEntry, RepoEntry, RoutineEntry } from "@/features/changes/change-entries";
import { turnParam } from "@/features/code/address";
import { isTaskFilePath } from "@/features/files/display-name";
import { at, type Target } from "@/lib/links";
import type { OpenItem } from "@/shell/open-item";

/*
 * Where what a line of History names leads. A thing opens where it always does, with its own History at
 * that change: a file by its version, a design or a routine by when it was changed. Null: nowhere,
 * because it is gone, or because it isn't one thing.
 */

export type Lead =
  | {
      item: OpenItem;
      /** The file whose History opens at this version. */
      version?: { nodeId: string; version: number };
      /** The design or the routine whose History opens at what was changed then. */
      moment?: { thing: string; at: string };
    }
  | { page: Target };

/** The title of a line. */
export function leadOf(entry: ChangeEntry): Lead | null {
  switch (entry.kind) {
    case "repo":
      return leadOfRepo(entry);
    case "routine":
      return leadOfRoutine(entry);
    case "files":
      return entry.things.length === 1 ? leadOfThing(entry.things[0]!) : null;
  }
}

/** One thing: a file, a design, a skill or a folder. */
export function leadOfThing({ kind, nodeId, name, path, gone, at: when, changes }: ChangedThing): Lead | null {
  if (gone) return null;
  const node = { id: nodeId, name };
  if (kind === "design") return { item: { kind: "design", design: node }, moment: { thing: nodeId, at: when } };
  if (kind === "folder" || kind === "skill") return { item: { kind: "node", node: { ...node, kind: "folder" } } };
  const version = changes.find((change) => change.nodeId === nodeId && change.kind !== "moved" && change.to !== null)?.to;
  const history = version ? { version: { nodeId, version } } : {};
  const task = isTaskFilePath(path) ? taskFileParts(name) : null;
  if (task) return { item: { kind: "task", id: task.key, title: task.title, file: node }, ...history };
  return { item: { kind: "node", node: { ...node, kind: "file" } }, ...history };
}

/** The pull request, else what the reader's own chat did there. Else what goes on in the repository. */
function leadOfRepo({ mountId, name, pullRequest, chatId }: RepoEntry): Lead {
  if (pullRequest) return { item: { kind: "pull", mountId, repo: name, number: pullRequest.number } };
  if (chatId) return { item: { kind: "change", from: { chatId }, mountId, repo: name } };
  return { page: at.repo({ id: mountId, repo: name }) };
}

/** Its lines, for its changed files: those of one turn, for who can read that, else all of them. `turn`: one of several. */
export function leadToLines(entry: RepoEntry, turn = entry.turns.length === 1 ? entry.turns[0] : undefined): Lead {
  const lead = leadOfRepo(entry);
  if (!("item" in lead) || (lead.item.kind !== "pull" && lead.item.kind !== "change")) return lead;
  const isKnown = turn !== undefined && turn.runId !== null && turn.turn !== null;
  return { item: { ...lead.item, ...(isKnown ? { tab: "turns", turn: turnParam({ runId: turn.runId!, turn: turn.turn! }) } : { tab: "files" }) } };
}

const leadOfRoutine = ({ routine, at: when }: RoutineEntry): Lead => ({ item: { kind: "routine", routine }, moment: { thing: routine.id, at: when } });

/** Who did it: a routine, or the reader's own chat or task an agent worked in. Never somebody else's. */
export function leadOfMaker(entry: ChangeEntry): Lead | null {
  const { routine, agent } = entry.by;
  if (routine) return { item: { kind: "routine", routine } };
  if (!agent) return null;
  const chatId = entry.kind === "files" ? entry.run?.chatId : entry.kind === "repo" ? entry.chatId : entry.changes.find((change) => change.chatId)?.chatId;
  if (chatId) return { item: { kind: "chat", chat: { id: chatId } } };
  const taskId = entry.kind === "files" ? entry.run?.taskId : null;
  return taskId ? { item: { kind: "task", id: taskId } } : null;
}
