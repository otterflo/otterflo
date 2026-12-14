import { designDisplayName } from "@otterflo/design";
import { taskPriorityLabels, taskStatusLabels } from "@otterflo/ui/lib/tasks";
import type { Chat } from "@/lib/api/types";
import { pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { currentPath, fileRole, type NodeRole } from "@/features/files/display-name";
import { designFiles } from "@/features/design/model/design-files";
import { describeTrigger } from "@/features/routines/triggers";
import type { Routine } from "@/features/routines/types";
import type { Project, Task } from "@/features/tasks/types";
import { formatDay, timeAgo } from "@/features/tasks/format";

/*
 * What a mention says about each kind of item (./item-card.tsx draws it), and a record row's
 * tooltip (./records): its title and the facts that are set. Plain functions over what the item's
 * own screens read.
 */

export type ItemKind = "task" | "project" | "design" | "file" | "folder" | "chat" | "routine" | "plugin" | "table";

export interface ItemFacts {
  kind: ItemKind;
  /** A task's key, shown before its title. */
  prefix?: string;
  title: string;
  meta: string[];
}

/** A task: status · assignee · due · priority, the ones that are set. */
export function taskFacts(task: Pick<Task, "id" | "title" | "status" | "assignee" | "due" | "priority">, now: Date = new Date()): ItemFacts {
  const due = formatDay(task.due, now);
  return {
    kind: "task",
    ...(task.id ? { prefix: task.id } : {}),
    title: task.title,
    meta: [
      task.status ? taskStatusLabels[task.status] : null,
      task.assignee?.name ?? null,
      due ? `Due ${due}` : null,
      task.priority && task.priority !== "none" ? taskPriorityLabels[task.priority] : null,
    ].filter((fact): fact is string => Boolean(fact)),
  };
}

/** A project: its team · done/total tasks. */
export function projectFacts(project: Pick<Project, "name" | "progress">, teamName: string | null | undefined): ItemFacts {
  const { done, total } = project.progress;
  return {
    kind: "project",
    title: project.name,
    meta: [teamName ?? null, total ? `${done}/${total} ${total === 1 ? "task" : "tasks"}` : "No tasks"].filter((fact): fact is string => Boolean(fact)),
  };
}

/** How a node reads in a chat: a design, a folder (a project's folder too, when Work has no project for it), or a file. */
export function nodeKind(role: NodeRole): "design" | "folder" | "file" {
  if (role === "design") return "design";
  if (role === "folder" || role === "tasks" || role === "projects" || role === "projectFolder") return "folder";
  return "file";
}

/** A file or a folder: its name, and its path. A design: its name, and how many artboards it has. */
export function nodeFacts(node: TreeNode, tree: TreeState): ItemFacts {
  const role = fileRole(node, tree);
  const kind = nodeKind(role);
  if (kind === "design") {
    const count = designFiles(tree, node.id).artboards.length;
    return { kind, title: designDisplayName(node.name), meta: [count ? `${count} ${count === 1 ? "artboard" : "artboards"}` : "No artboards"] };
  }
  return { kind, title: node.name, meta: [pathOf(tree, node.id) ?? currentPath(node, tree)] };
}

/** "Active 4 min ago", "Active yesterday", "Active Nov 28". */
export function activityLabel(iso: string | null | undefined, now: Date = new Date()): string | null {
  const ago = timeAgo(iso, now);
  if (!ago) return null;
  return `Active ${/^[A-Z][a-z]+day$/.test(ago) ? ago.toLowerCase() : ago}`;
}

/** A chat: its title, and when it last moved. */
export function chatFacts(chat: Pick<Chat, "title" | "updatedAt">, now: Date = new Date()): ItemFacts {
  return { kind: "chat", title: chat.title?.trim() || "New chat", meta: [activityLabel(chat.updatedAt, now)].filter((fact): fact is string => Boolean(fact)) };
}

/** A routine: its name, and its schedule (its first trigger in a few words, `+1` for more). */
export function routineFacts(routine: Pick<Routine, "name" | "state" | "triggers">): ItemFacts {
  const [first, ...more] = routine.triggers;
  const when = first ? `${describeTrigger(first, { short: true })}${more.length ? ` +${more.length}` : ""}` : "No trigger";
  return { kind: "routine", title: routine.name, meta: routine.state === "paused" ? ["Paused", when] : [when] };
}

/** A plugin (a database or an app account): its name, and what it is. */
export function pluginFacts(name: string, what: string | null | undefined): ItemFacts {
  return { kind: "plugin", title: name, meta: what ? [what] : [] };
}

/** A database's table: its name (`public.contacts`), and its database. */
export function tableFacts(tableId: string, sourceName: string | null | undefined): ItemFacts {
  return { kind: "table", title: tableId, meta: sourceName ? [sourceName] : [] };
}
