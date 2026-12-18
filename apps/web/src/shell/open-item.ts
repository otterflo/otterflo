import { createContext, useContext } from "react";
import { at, pathIn, type ChatRef, type FileRef, type NamedRef, type Target } from "@/lib/links";
import { getNode, nodeAtPath, type TreeState } from "@/lib/tree/tree-state";
import type { ItemRef } from "@/features/chats/item-cards/item-links";
import { designOf } from "@/features/files/open-node";
import { isSkillNode } from "@/features/files/display-name";
import { changesTabId, pullTabId, type PullPageTab } from "@/features/files/page-tabs";

/*
 * Where an item opens (contracts/web-addresses.md, "Where things open"): in the activity the
 * person is in, when that activity can show it; otherwise in the item's own activity. So a task
 * opened from a chat in the Files tab stays in Files, and the same chip in Chats opens Tasks.
 *
 * - Files shows any file: a task's file (the task page in Files), a design (its editor beside the
 *   tree), a file inside a design (that design), any other file; a folder or a project's folder
 *   in its tree; a chat in its chat column, beside what it shows; a database's table. A skill (a
 *   folder holding SKILL.md) opens as the skill in a tab, its page beside the chat, as a design opens
 *   its editor (contracts/skills.md, "The skill page"). A turn's changes and a pull request are
 *   Files' own too: tabs beside the chat, wherever they are opened from.
 * - Tasks shows tasks and projects. Design shows designs.
 * - Anywhere else (Chats, Search, the Inbox, Routines, Plugins, Settings) an item opens in its own
 *   activity: a task or a project in Tasks, a design in Design, a file or a folder in Files, a
 *   chat in Chats, a routine in Routines, a database or an app account in Plugins.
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
  /** A turn's changes in one repo (contracts/git-changes.md, G1's panel): a tab in Home, beside the chat. */
  | { kind: "changes"; runId: string; turn: number; mountId: string }
  /**
   * A mounted repo's pull request (contracts/pull-request-review.md): a tab in Home, beside the chat,
   * at its own address; `tab` and `path` open its Files tab at a file. `repo` only makes the address read well.
   */
  | { kind: "pull"; mountId: string; number: number; tab?: PullPageTab; path?: string; repo?: string | null };

/** The activities items open in. */
export type OpenActivity = "files" | "tasks" | "design" | "chats" | "routines" | "plugins";

export type Opening =
  /**
   * Go to the item's page. `file`: the node Files opens in a tab there (a file, a design, a task's
   * file); `chat`: the chat Files shows beside it (`?chat=`); `reveal`: a folder Files shows in its
   * tree on arrival; `link`: what a link to it points at, when not `to`; `search`: the page's own
   * query (a project's Tasks tab, `?tab=tasks`).
   */
  | { how: "go"; activity: OpenActivity; to: Target; file?: string; chat?: string; reveal?: string; link?: Target; search?: Record<string, string> }
  /** Files shows the chat in its chat column, beside whatever it shows: the page stays. */
  | { how: "beside"; activity: "files"; chat: string }
  /** Files shows the folder in its tree, its folders opened and it selected: the page stays. */
  | { how: "reveal"; activity: "files"; folder: string; link: Target };

export interface OpenContext {
  /** The workspace's tree: whether a node is a design, a folder or a file. */
  tree: TreeState;
  /** The chat the item was named in: Files opens files beside it. */
  chat?: string | null;
}

/** Where `item` opens for someone in `from`: there when it can show it, else in its own activity. */
export function openingOf(from: ActivityId, item: OpenItem, context: OpenContext): Opening {
  const here = from === "files" ? inFiles(item, context) : from === "tasks" ? inTasks(item) : from === "design" ? inDesign(item, context) : null;
  return here ?? ownOpening(item, context);
}

/** Where `item` opens in its own activity, wherever the person is. */
export function ownOpening(item: OpenItem, context: OpenContext): Opening {
  const chat = context.chat ?? undefined;
  switch (item.kind) {
    case "task":
    case "project":
      return inTasks(item)!;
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
      return { how: "go", activity: "routines", to: at.routine(item.routine) };
    case "database":
      return { how: "go", activity: "plugins", to: at.database(item.source) };
    case "account":
      return { how: "go", activity: "plugins", to: at.pluginAccount(item.account) };
    case "table":
      return { how: "go", activity: "files", to: at.table(item.source, item.tableId), ...withChat(chat) };
    case "changes":
    case "pull":
      return gitOpening(item, chat);
  }
}

/** Files: every file as itself, folders in the tree, chats beside, tables. Null for what it can't show. */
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
    case "chat":
      return { how: "beside", activity: "files", chat: item.chat.id };
    case "table":
      return { how: "go", activity: "files", to: at.table(item.source, item.tableId), ...withChat(chat) };
    case "changes":
    case "pull":
      return gitOpening(item, chat);
    default:
      return null;
  }
}

/** A project's Tasks tab, in Tasks, wherever the person is (First Light, a project's card in a chat: View tasks). */
export function projectTasksOpening(project: NamedRef): Extract<Opening, { how: "go" }> {
  return { how: "go", activity: "tasks", to: at.project(project), search: { tab: "tasks" } };
}

/** Tasks: tasks and projects. */
function inTasks(item: OpenItem): Opening | null {
  if (item.kind === "task") return { how: "go", activity: "tasks", to: at.task({ id: item.id, title: item.title }) };
  if (item.kind === "project") return { how: "go", activity: "tasks", to: at.project(item.project) };
  return null;
}

/** Design: a design, full width; a file inside one opens its design. */
function inDesign(item: OpenItem, context: OpenContext): Opening | null {
  if (item.kind === "design") return { how: "go", activity: "design", to: at.design(item.design) };
  if (item.kind !== "node") return null;
  const design = designOf(context.tree, item.node.id);
  return design ? { how: "go", activity: "design", to: at.design(design) } : null;
}

const withChat = (chat: string | undefined): { chat?: string } => (chat ? { chat } : {});

/**
 * A turn's changes or a pull request, in a tab in Files beside the chat. A turn's changes have no
 * address of their own (Home's, as a repo's file at a branch); a pull request has its page's.
 */
function gitOpening(item: Extract<OpenItem, { kind: "changes" | "pull" }>, chat: string | undefined): Opening {
  if (item.kind === "changes") return { how: "go", activity: "files", to: at.home(), file: changesTabId(item.runId, item.turn, item.mountId), ...withChat(chat) };
  return {
    how: "go",
    activity: "files",
    to: at.pull({ id: item.mountId, repo: item.repo }, item.number, item.tab),
    file: pullTabId(item.mountId, item.number),
    ...(item.path ? { search: { path: item.path } } : {}),
    ...withChat(chat),
  };
}

/** A skill's folder: the skill, in a tab in Files beside the chat, as a design opens its editor. Null for anything else. */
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
function pathWithChat(path: string, chat: string | undefined, search: Record<string, string> = {}): string {
  const query = new URLSearchParams({ ...search, ...(chat ? { chat } : {}) }).toString();
  return query ? `${path}?${query}` : path;
}

/**
 * What a link to an opening points at (a new tab, the status bar): its page, the chat beside it;
 * a chat beside Files' page is Files with that chat; a folder its own file address.
 */
export function openingHref(workspaceSlug: string, opening: Opening): string {
  switch (opening.how) {
    case "beside":
      return pathWithChat(pathIn(workspaceSlug, at.home()), opening.chat);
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
