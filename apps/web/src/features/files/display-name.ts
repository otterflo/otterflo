import { pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";

/*
 * The names people see (W74, "intelligent Markdown files"). Markdown files stay `.md` on disk,
 * for sync and agents, but Otterflo shows them by what they are:
 *
 * - a page: `launch-plan.md` shows as "launch-plan";
 * - a task: `/Marketing/tasks/MKT-12 Draft launch emails.md` shows as "MKT-12 Draft launch emails";
 * - a project: `/Marketing/Spring launch/project.md` shows as "Spring launch";
 * - every other file keeps its extension (`leads.csv`, `logo.png`).
 *
 * Where the real name matters it stays: downloads, "Copy link", and paths shown as paths (for
 * agents, or "tasks/MKT-12 Draft launch emails.md" under a task). The rules for task and project
 * files mirror the API's (apps/api/src/tasks/lib/task-paths.ts).
 */

const TASKS_FOLDER = "tasks";
const PROJECT_FILE = "project.md";
const MD = /\.md$/i;

const segmentsOf = (path: string) => path.split("/").filter(Boolean);

/** A task file: a `.md` directly in a folder named `tasks`, below a team folder (or a project's). */
export function isTaskFilePath(path: string): boolean {
  const segments = segmentsOf(path);
  if (segments.length < 3) return false;
  const name = segments[segments.length - 1]!;
  return segments[segments.length - 2]!.toLowerCase() === TASKS_FOLDER && MD.test(name) && name.length > 3;
}

/** A project's details: `project.md` in a folder inside a team folder. */
export function isProjectFilePath(path: string): boolean {
  const segments = segmentsOf(path);
  return segments.length >= 3 && segments[segments.length - 1]!.toLowerCase() === PROJECT_FILE && !isTaskFilePath(path);
}

/** A Markdown page: a name ending in `.md`, in any case, with something before it. */
export function isPageName(name: string): boolean {
  return MD.test(name) && name.length > 3;
}

/** A page's name without `.md`; any other name as it is. */
export function pageStem(name: string): string {
  return isPageName(name) ? name.slice(0, -3) : name;
}

/** What a file is, for its icon and how it opens. */
export type FileRole = "task" | "project" | "page" | "file";

export function fileRoleAt(name: string, path: string | null | undefined): FileRole {
  if (path && isTaskFilePath(path)) return "task";
  if (path && isProjectFilePath(path)) return "project";
  return isPageName(name) ? "page" : "file";
}

/** The name to show for a file at `path` (folders keep theirs). */
export function displayNameAt(name: string, path: string | null | undefined, kind: "file" | "folder" = "file"): string {
  if (kind === "folder") return name;
  if (path && isProjectFilePath(path)) {
    const segments = segmentsOf(path);
    return segments[segments.length - 2] ?? name;
  }
  return pageStem(name);
}

/** A node's path as the tree knows it now (a folder rename changes it without an event), else the server's. */
export function currentPath(node: Pick<TreeNode, "id" | "path">, state?: TreeState | null): string {
  return (state ? pathOf(state, node.id) : null) ?? node.path;
}

/** The name to show for a node. Pass the tree so a renamed folder's files read right. */
export function displayName(node: Pick<TreeNode, "id" | "name" | "path" | "kind">, state?: TreeState | null): string {
  return displayNameAt(node.name, currentPath(node, state), node.kind);
}

export function fileRole(node: Pick<TreeNode, "id" | "name" | "path" | "kind">, state?: TreeState | null): FileRole | "folder" {
  return node.kind === "folder" ? "folder" : fileRoleAt(node.name, currentPath(node, state));
}

/** The last part of a path, shown by its display name: `/Marketing/plan.md` → "plan". */
export function displayNameOfPath(path: string): string {
  const segments = segmentsOf(path);
  return displayNameAt(segments[segments.length - 1] ?? path, path);
}

// Renaming ---------------------------------------------------------------------------------

/** What the rename field edits: a page's stem (with ".md" shown after it), or the whole name. */
export function renameParts(name: string): { value: string; suffix: string | null } {
  return isPageName(name) ? { value: name.slice(0, -3), suffix: name.slice(-3) } : { value: name, suffix: null };
}

/**
 * The new name from what was typed in the rename field. A page keeps its `.md` (in the case it
 * had), and typing ".md" at the end doesn't double it. Empty when nothing was typed.
 */
export function renamedName(original: string, typed: string): string {
  const { suffix } = renameParts(original);
  const trimmed = typed.trim();
  if (!suffix) return trimmed;
  const stem = trimmed.replace(MD, "").trim();
  return stem ? `${stem}${suffix}` : "";
}

/** "New page" names: `Untitled.md`, then `Untitled 2.md`, `Untitled 3.md`… */
export const NEW_PAGE_NAME = "Untitled.md";

// Tasks ------------------------------------------------------------------------------------

/** The task row for a file: matched by node, else by path (regardless of case, as storage compares names). */
export function taskForNode<T extends { nodeId?: string | null; path: string }>(
  tasks: readonly T[] | undefined,
  node: { id: string; path: string },
): T | undefined {
  if (!tasks) return undefined;
  const byNode = tasks.find((task) => task.nodeId === node.id);
  if (byNode) return byNode;
  const path = node.path.toLowerCase();
  return tasks.find((task) => !task.nodeId && task.path.toLowerCase() === path);
}
