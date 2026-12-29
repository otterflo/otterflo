import { taskStatusLabels, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { changeTags, type ChangeTag } from "@/features/changes/change-tags";
import type { ChatWorkById } from "@/features/chats/chat-work";
import { chatFocusOf, type ChatWithFocus } from "@/features/chats/focus-api";
import { displayName, fileRole, isOneItemFolder } from "@/features/files/display-name";
import type { Place, Places } from "@/features/files/home/place";
import { placeMark } from "@/features/files/home/place-mark";
import { aboutShown, chatLine, chatStands, type ChatRun } from "@/features/side-panel/chat-line";
import { tagOf, type TaskReader } from "@/features/tasks/task-display";
import type { TaskFiles } from "@/features/tasks/task-files";
import type { TaskSummary } from "@/features/tasks/types";
import type { Chat } from "@/lib/api/types";
import { rowTime } from "@/lib/time";
import { ancestorsOf, descendantIds, getNode, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import type { CommandEntry, CommandPlace } from "@/shell/commands";
import type { SearchResult } from "./api";
import { folderLabel } from "./search-state";

/*
 * What a row of ⌘K says besides a name: how the thing stands, the team folder it is in, and when it last
 * changed, as its row in a list says it. From what the app knows already, so nothing is asked for a row.
 * Plain functions; ./use-row-facts.ts gives them the lists.
 */

export type RowFacts = Pick<CommandEntry, "tags" | "place" | "time" | "working" | "tip">;

/** What the rows are read from. A list that isn't read yet leaves its words out. */
export interface RowWorld {
  tree: TreeState;
  places: Places;
  /** Who is looking, with their open questions. */
  reader: TaskReader;
  taskOf: TaskFiles["taskOf"];
  chats: readonly Chat[];
  work: ChatWorkById | undefined;
  /** The runs going now, for this reader; null until they are known. */
  running: readonly ChatRun[] | null;
  now: Date;
}

/** The folders on the way to something, its team's first: "Customer Success / Help center". */
export function wayTo(node: TreeNode, tree: TreeState): string {
  // A project's page says where the project is, not that it is in its own folder.
  const thing = fileRole(node, tree) === "project" && node.parentId ? (getNode(tree, node.parentId) ?? node) : node;
  return ancestorsOf(tree, thing.id)
    .map((folder) => displayName(folder, tree))
    .join(" / ");
}

/** A folder at the right of a row, with the way to the thing in it. */
export const folderPlace = (place: Place | null, path?: string): CommandPlace | undefined => (place ? { ...placeMark(place), ...(path ? { path } : {}) } : undefined);

/** A design and a skill are folders: they changed when the newest thing in them did. */
function changedAt(node: TreeNode, tree: TreeState): string {
  if (!isOneItemFolder(node, tree)) return node.updatedAt;
  return descendantIds(tree, node.id).reduce((newest, id) => {
    const at = getNode(tree, id)?.updatedAt ?? "";
    return Date.parse(at) > Date.parse(newest) ? at : newest;
  }, node.updatedAt);
}

/** The files, designs and projects that a chat waiting for this person is about. */
export function waitingThings({ chats, work, running, reader, tree }: Pick<RowWorld, "chats" | "work" | "running" | "reader" | "tree">): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const chat of chats) {
    const about = work?.[chat.id]?.about;
    if (!about || about.kind === "repo" || about.kind === "team") continue;
    if (chatStands(chat, running, reader.me).waitsFor !== "you") continue;
    const { nodeId } = aboutShown(about, tree);
    if (nodeId) ids.add(nodeId);
  }
  return ids;
}

/** A file, a design, a skill or a project's page. */
export function fileFacts(node: TreeNode, world: RowWorld, waiting: ReadonlySet<string> = waitingThings(world)): RowFacts {
  const { tree, places, taskOf, now } = world;
  const role = fileRole(node, tree);
  const task = role === "task" ? taskOf(node) : undefined;
  const way = wayTo(node, tree);
  const waits = waiting.has(node.id) || (role === "project" && node.parentId !== null && waiting.has(node.parentId));
  return {
    tags: waits ? changeTags({ waiting: true }) : task ? taskTags(task, world.reader) : [],
    place: folderPlace(places.ofRoot(node.rootId), way),
    time: rowTime(changedAt(node, tree), now),
    tip: [way, role === "project" ? null : displayName(node, tree)].filter(Boolean).join(" / "),
  };
}

const statusTag = (status: TaskStatus | null): ChangeTag[] => (status ? [{ tone: "gray", text: taskStatusLabels[status] }] : []);

/** How a task stands: what its card says, else the column it is in. */
function taskTags(task: TaskSummary, reader: TaskReader): ChangeTag[] {
  const tag = tagOf(task, reader);
  return tag ? [{ tone: tag.tone, text: tag.text }] : statusTag(task.status);
}

export function taskFacts(task: TaskSummary, { reader, places, now }: RowWorld): RowFacts {
  return {
    tags: taskTags(task, reader),
    place: folderPlace(places.ofTeam(task.teamId)),
    time: rowTime(task.updatedAt, now),
    tip: [task.id, task.title].filter(Boolean).join(" "),
  };
}

/** A chat, with the tags its row in the side panel has. */
export function chatFacts(chat: ChatWithFocus, { work, running, reader, places, now }: RowWorld): RowFacts {
  const facts = work?.[chat.id] ?? null;
  const stands = chatStands(chat, running, reader.me);
  const line = chatLine(chat, facts, stands, { readerId: reader.me });
  const about = facts?.about;
  // A file without a team is in the reader's own Private.
  const place = about && !about.teamId ? (about.kind === "file" ? ({ kind: "private" } as const) : null) : places.ofTeam(about?.teamId ?? chatFocusOf(chat)?.teamId);
  return { tags: line?.tags ?? [], place: folderPlace(place), time: rowTime(chat.updatedAt, now), working: stands.working };
}

const statusOf = (value: string | null): TaskStatus | null => (value !== null && Object.hasOwn(taskStatusLabels, value) ? (value as TaskStatus) : null);

/** A result, or a source an answer cites. */
export type Found = Pick<SearchResult, "kind" | "title" | "path" | "nodeId" | "taskId" | "chatId" | "teamId" | "status"> & { updatedAt: string | null };

/** What the API found: as the app knows the thing, else as the answer says it. */
export function resultFacts(result: Found, world: RowWorld, waiting?: ReadonlySet<string>): RowFacts {
  const said: RowFacts = {
    place: folderPlace(world.places.ofTeam(result.teamId), folderLabel(result.path)),
    time: rowTime(result.updatedAt, world.now),
  };
  if (result.kind === "chat") {
    const chat = world.chats.find((each) => each.id === result.chatId);
    return chat ? chatFacts(chat, world) : said;
  }
  const node = result.nodeId ? getNode(world.tree, result.nodeId) : undefined;
  if (result.kind === "file") return node ? fileFacts(node, world, waiting) : said;
  const task = result.nodeId ? world.taskOf({ id: result.nodeId, path: result.path ?? "" }) : undefined;
  if (task) return taskFacts(task, world);
  return { ...said, tags: statusTag(statusOf(result.status)), tip: [result.taskId, result.title].filter(Boolean).join(" ") };
}

/** A task's title, after its ID while that is what is typed: "CUS-12 Help article". Its tooltip has both. */
export function taskLabel(id: string | null, title: string, query: string): string {
  const typed = query.trim().toLowerCase();
  return id && typed.length > 1 && id.toLowerCase().includes(typed) ? `${id} ${title}` : title;
}
