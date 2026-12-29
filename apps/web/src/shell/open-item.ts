import { createContext, useContext } from "react";
import { at, pathIn, type ChatRef, type FileRef, type NamedRef, type Target } from "@/lib/links";
import { getNode, nodeAtPath, type TreeState } from "@/lib/tree/tree-state";
import type { ItemRef } from "@/features/chats/item-cards/item-links";
import { designOf } from "@/features/files/open-node";
import { isSkillNode } from "@/features/files/display-name";
import type { ChangeTab } from "@/features/code/address";
import { tableTabId } from "@/features/sources/table-tab";

/*
 * Where an item opens (contracts/web-addresses.md, "Where things open"): in the activity the
 * person is in, when that activity can show it; otherwise in the item's own activity. So a task
 * opened from a chat in the Files tab stays in Files, and the same chip in Chats opens Tasks.
 *
 * - Files shows any file: a task's file (the task page in Files), a design (its editor beside the
 *   tree), a file inside a design (that design), any other file; a folder or a project's folder
 *   in its tree; a database's table. A skill (a folder holding SKILL.md) opens as the skill in a
 *   tab, as a design opens its editor (contracts/skills.md, "The skill page").
 * - Tasks shows tasks and projects. Design shows designs. Code shows code changes, from everywhere.
 * - Chats shows what a chat names beside that chat, when Files would show it in a tab.
 * - Anywhere else (Search, the Inbox, Routines, Plugins, Settings) an item opens in its own
 *   activity: a task or a project in Tasks, a design in Design, a file or a folder in Files, a
 *   routine in Routines, a database or an app account in Plugins.
 * - A chat opens beside the page the person is on, wherever that is (features/chats/beside), and an
 *   item a chat names takes that chat along to its page.
 *
 * Every place that opens something asks here (./use-open-item.ts does the opening), with the
 * activity the tab shows (`CurrentActivityContext`). Deep links don't: an address opens in the
 * activity it names. Plain functions, so the tests need no DOM.
 */

/** The activity the person is in: an id from ./registry.ts, or null outside any (a gallery, a test). */
export type ActivityId = string | null;

/** The activity the tab shows, for everything drawn in it (./app-frame.tsx provides it from the route). */
export const CurrentActivityContext = createContext<ActivityId>(null);

export function useCurrentActivity(): ActivityId {
  return useContext(CurrentActivityContext);
}

/** The chat what is drawn here stands beside, on Chats (features/files/editor/opened-item.tsx): what it links to opens beside that chat too. */
export const BesideChatContext = createContext<string | null>(null);

/** Something to open, as the place that shows it knows it. */
export type OpenItem =
  /** A task by its ID. `file` is its task file: Files opens that; undefined while not known, null when it has none. */
  | { kind: "task"; id: string; title?: string | null; file?: FileRef | null }
  /** A project. `folder` is its folder: Files shows it in the tree; undefined while not known, null when it has none. */
  | { kind: "project"; project: NamedRef; folder?: FileRef | null }
  /** A node of the tree: a file, a folder, a design or a file inside one (the tree tells them apart). */
  | { kind: "node"; node: FileRef & { kind?: "file" | "folder" } }
  /** A design known to be one before the tree has it (one just made). */
  | { kind: "design"; design: FileRef }
  | { kind: "chat"; chat: ChatRef }
  | { kind: "routine"; routine: NamedRef }
  /** A database's page in Plugins. */
  | { kind: "database"; source: NamedRef }
  /** An app account's page in Plugins. */
  | { kind: "account"; account: { id: string; handle?: string | null } }
  /** A database's table, which Files shows. */
  | { kind: "table"; source: NamedRef; tableId: string }
  /** The Guide, or one team folder's part of it. */
  | { kind: "guide"; teamId: string | null }
  /**
   * What a chat or a task did in a mounted repo, for a place that knows no open pull request of it: its
   * page in Code, which leads on to the pull request when there is one (features/code/change-item.ts).
   */
  | ({ kind: "change"; from: { chatId: string } | { taskId: string } } & InCode)
  /** A mounted repo's pull request (contracts/pull-request-review.md): its page in Code. */
  | ({ kind: "pull"; number: number } & InCode);

/** Where in Code: the repo, whose name only makes the address read well, and the code at a file or as one turn left it. */
interface InCode {
  mountId: string;
  repo?: string | null;
  tab?: ChangeTab;
  path?: string;
  /** `<run>:<turn>` (features/code/review-reads.ts). */
  turn?: string;
}

/** The activities items open in. */
export type OpenActivity = "files" | "tasks" | "design" | "code" | "chats" | "routines" | "plugins";

export type Opening =
  /**
   * Go to the item's page. `file`: the node Files opens in a tab there (a file, a design, a task's
   * file); `chat`: the chat beside it (`?chat=`); `reveal`: a folder Files shows in its tree on
   * arrival; `link`: what a link to it points at, when not `to`; `search`: the page's own query (a
   * project's Tasks tab, `?tab=tasks`), where undefined takes one off the page that is open.
   */
  | { how: "go"; activity: OpenActivity; to: Target; file?: string; chat?: string; reveal?: string; link?: Target; search?: Record<string, string | undefined> }
  /** The chat shows beside the page, which stays; `activity` is where a link to it leads. */
  | { how: "beside"; activity: "files" | "chats"; chat: string; link: Target }
  /** Chats shows it beside the chat, which stays: `file` is its tab's id in Files, `link` its own page. */
  | { how: "atChat"; activity: "chats"; chat: string; file: string; link: Target }
  /** Files shows the folder in its tree, its folders opened and it selected: the page stays. */
  | { how: "reveal"; activity: "files"; folder: string; link: Target };

export interface OpenContext {
  /** The workspace's tree: whether a node is a design, a folder or a file. */
  tree: TreeState;
  /** The chat the item was named in: its page opens with that chat beside it. */
  chat?: string | null;
}

/** Where `item` opens for someone in `from`: there when it can show it, else in its own activity. */
export function openingOf(from: ActivityId, item: OpenItem, context: OpenContext): Opening {
  if (item.kind === "chat") return { how: "beside", activity: from === "files" ? "files" : "chats", chat: item.chat.id, link: at.chat(item.chat) };
  const here =
    from === "files" ? inFiles(item, context) : from === "tasks" ? inTasks(item, context) : from === "design" ? inDesign(item, context) : from === "chats" ? atChat(item, context) : null;
  return here ?? ownOpening(item, context);
}

/** Where `item` opens in its own activity, wherever the person is. */
export function ownOpening(item: OpenItem, context: OpenContext): Opening {
  const chat = context.chat ?? undefined;
  switch (item.kind) {
    case "task":
    case "project":
      return inTasks(item, context)!;
    case "design":
      return inDesign(item, context)!;
    case "node":
      if (designOf(context.tree, item.node.id)) return inDesign(item, context)!;
      if (skillOpening(item.node, context.tree, chat)) return skillOpening(item.node, context.tree, chat)!;
      // A folder opens nowhere of its own: Files, with it shown in the tree.
      if (isFolder(item.node, context.tree)) return { how: "go", activity: "files", to: at.home(), reveal: item.node.id, link: at.file(item.node), ...withChat(chat) };
      return inAFilesTab(item.node, chat);
    case "chat":
      return { how: "go", activity: "chats", to: at.chat(item.chat) };
    case "routine":
      return { how: "go", activity: "routines", to: at.routine(item.routine), ...withChat(chat) };
    case "database":
      return { how: "go", activity: "plugins", to: at.database(item.source), ...withChat(chat) };
    case "account":
      return { how: "go", activity: "plugins", to: at.pluginAccount(item.account), ...withChat(chat) };
    case "table":
      return { how: "go", activity: "files", to: at.table(item.source, item.tableId), ...withChat(chat) };
    case "change":
      return codeOpening(item, at.branch({ id: item.mountId, repo: item.repo }, item.from, item.tab), chat);
    case "guide":
      return { how: "go", activity: "files", to: at.guide(), search: { team: item.teamId ?? undefined }, ...withChat(chat) };
    case "pull":
      return codeOpening(item, at.pull({ id: item.mountId, repo: item.repo }, item.number, item.tab), chat);
  }
}

/** Files: every file as itself, folders in the tree, tables. Null for what it can't show. */
function inFiles(item: OpenItem, context: OpenContext): Opening | null {
  const chat = context.chat ?? undefined;
  switch (item.kind) {
    case "task":
      return item.file ? inAFilesTab(item.file, chat) : null;
    case "project":
      return item.folder ? { how: "reveal", activity: "files", folder: item.folder.id, link: at.file(item.folder) } : null;
    case "design":
      return inAFilesTab(item.design, chat);
    case "node": {
      // A design, or a file inside one: the design, in its editor.
      const design = designOf(context.tree, item.node.id);
      if (design) return inAFilesTab(design, chat);
      const skill = skillOpening(item.node, context.tree, chat);
      if (skill) return skill;
      if (isFolder(item.node, context.tree)) return { how: "reveal", activity: "files", folder: item.node.id, link: at.file(item.node) };
      return inAFilesTab(item.node, chat);
    }
    case "table":
      return { how: "go", activity: "files", to: at.table(item.source, item.tableId), ...withChat(chat) };
    default:
      return null;
  }
}

/**
 * Chats: what a chat names, beside that chat, when Files would show it in a tab. Null for the rest:
 * a task, a project, a routine, a plugin, a code change and a folder have pages of their own.
 */
function atChat(item: OpenItem, context: OpenContext): Opening | null {
  const { chat } = context;
  if (!chat || item.kind === "task" || item.kind === "project") return null;
  const own = inFiles(item, context);
  if (own?.how !== "go") return null;
  const file = item.kind === "table" ? tableTabId(item.source.id, item.tableId) : own.file;
  return file ? { how: "atChat", activity: "chats", chat, file, link: designLink(item, context) ?? own.to } : null;
}

/** A design's own page, for a link to it; null for anything else. */
function designLink(item: OpenItem, context: OpenContext): Target | null {
  const design = inDesign(item, context);
  return design?.how === "go" ? design.to : null;
}

/** A project's Tasks tab, in Tasks, wherever the person is (First Light, a project's card in a chat: View tasks). */
export function projectTasksOpening(project: NamedRef): Extract<Opening, { how: "go" }> {
  return { how: "go", activity: "tasks", to: at.project(project), search: { tab: "tasks" } };
}

/** Tasks: tasks and projects. */
function inTasks(item: OpenItem, { chat }: OpenContext): Opening | null {
  if (item.kind === "task") return { how: "go", activity: "tasks", to: at.task({ id: item.id, title: item.title }), ...withChat(chat) };
  if (item.kind === "project") return { how: "go", activity: "tasks", to: at.project(item.project), ...withChat(chat) };
  return null;
}

/** Design: a design, full width; a file inside one opens its design. */
function inDesign(item: OpenItem, context: OpenContext): Opening | null {
  if (item.kind === "design") return { how: "go", activity: "design", to: at.design(item.design), ...withChat(context.chat) };
  if (item.kind !== "node") return null;
  const design = designOf(context.tree, item.node.id);
  return design ? { how: "go", activity: "design", to: at.design(design), ...withChat(context.chat) } : null;
}

const withChat = (chat: string | null | undefined): { chat?: string } => (chat ? { chat } : {});

/** A change's page in Code. */
const codeOpening = ({ path, turn }: InCode, to: Target, chat: string | undefined): Opening => ({
  how: "go",
  activity: "code",
  to,
  ...(path || turn ? { search: { ...(path ? { path } : {}), ...(turn ? { turn } : {}) } } : {}),
  ...withChat(chat),
});

/** A skill's folder: the skill, in a tab in Files, as a design opens its editor. Null for anything else. */
function skillOpening(node: FileRef, tree: TreeState, chat: string | undefined): Opening | null {
  const found = getNode(tree, node.id);
  if (!found || !isSkillNode(found, tree)) return null;
  return inAFilesTab({ id: found.id, name: found.name }, chat);
}

/** A node in a tab in Files, at its file address. */
const inAFilesTab = (node: FileRef, chat: string | undefined): Opening => ({ how: "go", activity: "files", to: at.file(node), file: node.id, ...withChat(chat) });

function isFolder(node: { id: string; kind?: "file" | "folder" }, tree: TreeState): boolean {
  return (getNode(tree, node.id)?.kind ?? node.kind) === "folder";
}

/**
 * Whether Files needs to look the item up before it can open it (a task's file, a project's
 * folder): only from Files, and only when the place that shows it didn't know.
 */
export function needsLookup(from: ActivityId, item: OpenItem): boolean {
  if (from !== "files") return false;
  return (item.kind === "task" && item.file === undefined) || (item.kind === "project" && item.folder === undefined);
}

/** `?chat=` on a path, after the page's own query when it has one. */
function pathWithChat(path: string, chat: string | undefined, search: Record<string, string | undefined> = {}): string {
  const query = new URLSearchParams(Object.entries({ ...search, chat }).flatMap(([key, value]) => (value ? [[key, value]] : []))).toString();
  return query ? `${path}?${query}` : path;
}

/**
 * What a link to an opening points at (a new tab, the status bar): its page, the chat beside it; a
 * chat its own page, in Files the chat there; a folder its own file address.
 */
export function openingHref(workspaceSlug: string, opening: Opening): string {
  switch (opening.how) {
    case "beside":
      return opening.activity === "files" ? pathWithChat(pathIn(workspaceSlug, at.home()), opening.chat) : pathIn(workspaceSlug, opening.link);
    case "atChat":
      return pathWithChat(pathIn(workspaceSlug, opening.link), opening.chat);
    case "reveal":
      return pathIn(workspaceSlug, opening.link);
    case "go":
      return pathWithChat(pathIn(workspaceSlug, opening.link ?? opening.to), opening.chat, opening.link ? {} : opening.search);
  }
}

/** A task's file, for Files to open: the tree's node (by id, else by path), else what the API said; null when it has none. */
export function taskFileOf(task: { nodeId?: string | null; path: string }, tree: TreeState): FileRef | null {
  const node = (task.nodeId ? getNode(tree, task.nodeId) : undefined) ?? nodeAtPath(tree, task.path);
  if (node) return { id: node.id, name: node.name };
  return task.nodeId ? { id: task.nodeId, name: task.path.split("/").filter(Boolean).pop() ?? null } : null;
}

/** An item a link names (features/chats/item-cards/item-links.ts), as something to open; its names come later. */
export function itemOfRef(ref: ItemRef, tree: TreeState): OpenItem {
  switch (ref.kind) {
    case "task":
      return { kind: "task", id: ref.taskId };
    case "project":
      return { kind: "project", project: { id: ref.projectId } };
    case "node":
      return { kind: "node", node: getNode(tree, ref.nodeId) ?? { id: ref.nodeId } };
    case "chat":
      return { kind: "chat", chat: { id: ref.chatId } };
    case "routine":
      return { kind: "routine", routine: { id: ref.routineId } };
    case "database":
      return { kind: "database", source: { id: ref.sourceId } };
    case "account":
      return { kind: "account", account: { id: ref.accountId } };
    case "table":
      return { kind: "table", source: { id: ref.sourceId }, tableId: ref.tableId };
  }
}
