import { childrenOf, findChild, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";

/*
 * Names and kinds of files (W74, "intelligent Markdown files"). Every file shows its real name,
 * `.md` included (the founder put the extension back on 2026-11-25), but Markdown files still open
 * by what they are, with their own icon:
 *
 * - a page: `launch-plan.md`, the page editor;
 * - a task: `/Marketing/Tasks/MKT-12 Draft launch emails.md`, with its status icon, the task view;
 * - a project: `/Marketing/Spring launch/project.md`, with the project icon.
 *
 * The rules for task and project files mirror the API's (apps/api/src/tasks/lib/task-paths.ts).
 * `pageStem` (the name without `.md`) is for slugs in links, never for names on screen.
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

const DESIGN = /\.design$/i;
const MANIFEST = "design.json";

/**
 * A folder still named `<name>.design`, in any case, with something before it: a design made
 * before 2026-12-03, which reads as one until the one-time rename (contracts/design.md, "Marked by
 * design.json").
 */
export function isLegacyDesignName(name: string): boolean {
  return DESIGN.test(name) && name.length > 7;
}

/**
 * A design (contracts/design.md, "Marked by design.json"): a folder holding `design.json` (any
 * case), or a legacy `<name>.design` folder. Files shows it as one item that opens on the design
 * canvas. Without the tree only the legacy name can tell.
 */
export function isDesignNode(node: Pick<TreeNode, "id" | "kind" | "name"> | null | undefined, state?: TreeState | null): boolean {
  if (!node || node.kind !== "folder") return false;
  if (isLegacyDesignName(node.name)) return true;
  const manifest = state ? findChild(state, node.id, MANIFEST) : undefined;
  return manifest?.kind === "file";
}

const SKILL_FILE = "skill.md";

/**
 * A skill (contracts/skills.md, "The skill folder"): a folder holding `SKILL.md` (any case). Files
 * shows it as one item, with the open book, that opens the skill's page; on the Mac's drive it stays
 * a plain folder. A design is never a skill, and without the tree nothing can tell.
 */
export function isSkillNode(node: Pick<TreeNode, "id" | "kind" | "name"> | null | undefined, state?: TreeState | null): boolean {
  if (!node || node.kind !== "folder" || !state || isDesignNode(node, state)) return false;
  return findChild(state, node.id, SKILL_FILE)?.kind === "file";
}

/** A skill folder's SKILL.md (any case). */
export function findSkillFile(state: TreeState, folderId: string): TreeNode | undefined {
  const file = findChild(state, folderId, SKILL_FILE);
  return file?.kind === "file" ? file : undefined;
}

/** A folder that shows as one item in the tree, not as a folder: a design or a skill. */
export function isOneItemFolder(node: Pick<TreeNode, "id" | "kind" | "name"> | null | undefined, state?: TreeState | null): boolean {
  return isDesignNode(node, state) || isSkillNode(node, state);
}

/**
 * A memory file (contracts/memory.md, "Scopes"): `MEMORY.md` (any case) at the top of a team
 * folder or of Private, or beside a project's `project.md`. Anywhere else it's an ordinary file.
 */
export function isMemoryFile(node: Pick<TreeNode, "id" | "kind" | "name" | "path" | "parentId">, state?: TreeState | null): boolean {
  if (node.kind !== "file" || node.name.toLowerCase() !== "memory.md") return false;
  const segments = segmentsOf(currentPath(node, state));
  if (segments.length === 2) return true;
  if (!state || !node.parentId) return false;
  return childrenOf(state, node.parentId).some((child) => child.kind === "file" && child.name.toLowerCase() === PROJECT_FILE);
}

/**
 * How a node shows in lists: a file's role, a design, a skill, a memory file, a folder, or one of
 * Work's folders, drawn as Work draws them: a `tasks` folder as Tasks, a project's folder (it holds
 * project.md) as a project.
 */
export type NodeRole = FileRole | "folder" | "design" | "skill" | "memory" | "tasks" | "projects" | "projectFolder";

/** A folder of task files: one named `tasks`, below a team folder (or a project's), as the API reads them. */
export function isTasksFolderPath(path: string): boolean {
  const segments = segmentsOf(path);
  return segments.length >= 2 && segments[segments.length - 1]!.toLowerCase() === TASKS_FOLDER;
}

/** What Files calls a `tasks` folder, as Work does. On disk it stays `tasks`. */
export const TASKS_FOLDER_LABEL = "Tasks";

const PROJECTS_FOLDER = "projects";

/** A team's projects folder: `projects` directly in a team folder (contracts/tasks-api.md, "The projects folder"). */
export function isProjectsFolderPath(path: string): boolean {
  const segments = segmentsOf(path);
  return segments.length === 2 && segments[1]!.toLowerCase() === PROJECTS_FOLDER;
}

/** What Files calls a team's `projects` folder, as Work does. On disk it stays `projects`. */
export const PROJECTS_FOLDER_LABEL = "Projects";

/** The name to show for a file at `path`: its real name, as on disk. */
export function displayNameAt(name: string, _path?: string | null, _kind: "file" | "folder" = "file"): string {
  return name;
}

/** A node's path as the tree knows it now (a folder rename changes it without an event), else the server's. */
export function currentPath(node: Pick<TreeNode, "id" | "path">, state?: TreeState | null): string {
  return (state ? pathOf(state, node.id) : null) ?? node.path;
}

/** The name to show for a node. Pass the tree so a renamed folder's files read right. */
export function displayName(node: Pick<TreeNode, "id" | "name" | "path" | "kind">, state?: TreeState | null): string {
  const path = currentPath(node, state);
  if (node.kind === "folder" && isTasksFolderPath(path)) return TASKS_FOLDER_LABEL;
  if (node.kind === "folder" && isProjectsFolderPath(path)) return PROJECTS_FOLDER_LABEL;
  return displayNameAt(node.name, path, node.kind);
}

export function fileRole(node: Pick<TreeNode, "id" | "name" | "path" | "kind"> & { parentId?: string | null }, state?: TreeState | null): NodeRole {
  if (node.kind === "folder") {
    if (isDesignNode(node, state)) return "design";
    if (isSkillNode(node, state)) return "skill";
    const path = currentPath(node, state);
    if (isTasksFolderPath(path)) return "tasks";
    if (isProjectsFolderPath(path)) return "projects";
    if (state && segmentsOf(path).length >= 2 && childrenOf(state, node.id).some((child) => child.kind === "file" && child.name.toLowerCase() === PROJECT_FILE)) {
      return "projectFolder";
    }
    return "folder";
  }
  if (isMemoryFile({ ...node, parentId: node.parentId ?? null }, state)) return "memory";
  return fileRoleAt(node.name, currentPath(node, state));
}

/** The last part of a path: `/Marketing/plan.md` → "plan.md". */
export function displayNameOfPath(path: string): string {
  const segments = segmentsOf(path);
  return displayNameAt(segments[segments.length - 1] ?? path, path);
}

// Renaming ---------------------------------------------------------------------------------

/**
 * What the rename field edits: the whole name, extension included (the part before it starts
 * selected). A legacy `.design` folder keeps its ending, shown after the field, until the one-time
 * rename; a design marked by design.json renames like any folder (contracts/design.md).
 */
export function renameParts(name: string): { value: string; suffix: string | null } {
  if (isLegacyDesignName(name)) return { value: name.slice(0, -7), suffix: name.slice(-7) };
  return { value: name, suffix: null };
}

/** The new name from what was typed in the rename field; empty when nothing was typed. */
export function renamedName(original: string, typed: string): string {
  const name = typed.trim();
  if (!name || !isLegacyDesignName(original) || isLegacyDesignName(name)) return name;
  return name + original.slice(-7);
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
