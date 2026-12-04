// Which files are tasks and projects. Framework-free.
//
// - Task files: any Markdown file directly in a folder named tasks/, below a team folder:
//   /Marketing/tasks/MKT-3 Plan.md, /Marketing/projects/Spring launch/tasks/MKT-12 Draft.md.
// - Projects: a folder inside a team folder with a project.md. The API makes them in the team's
//   projects/ folder (/Marketing/projects/Spring launch/project.md), and one anywhere else in the
//   team folder counts too (contracts/tasks-api.md, "The projects folder").
// Names compare regardless of case, like the storage service compares them.
import { PROJECT_FILE_NAME } from './project-file.js';

/** The folder that holds a team's own tasks, and a project's. */
export const TASKS_FOLDER = 'tasks';
/** The folder in a team folder that holds its projects (contracts/tasks-api.md, "The projects folder"). */
export const PROJECTS_FOLDER = 'projects';

/** `tasks` and `projects`, in any case, are the team's own folders: no project takes their name. */
export function isReservedProjectName(name: string): boolean {
  const key = name.trim().toLowerCase();
  return key === TASKS_FOLDER || key === PROJECTS_FOLDER;
}

/** Why a reserved name can't be a project's. */
export const reservedProjectNameMessage = (name: string) =>
  `"${name.trim()}" isn't a project name: tasks and projects are the team's own folders. Pick another name.`;

/** Why no project can be made while a file takes the projects folder's place. */
export const projectsFolderIsFileMessage = (path: string) =>
  `${path} is a file, so the team has no projects folder to hold its projects. Rename or move that file, then try again.`;

/** Task files and project.md files larger than this are listed with an error, never read. */
export const MAX_TASK_FILE_BYTES = 512 * 1024;

/** The error for a task file or project.md over MAX_TASK_FILE_BYTES. */
export const tooLargeMessage = (what: string) => `${what} is larger than ${MAX_TASK_FILE_BYTES / 1024} KB, so Otterflo doesn't read it. Make it smaller.`;

export const segmentsOf = (path: string) => path.split('/').filter(Boolean);

export function dirname(path: string): string {
  const segments = segmentsOf(path);
  segments.pop();
  return `/${segments.join('/')}`;
}

export function basename(path: string): string {
  return segmentsOf(path).at(-1) ?? '';
}

export function joinPath(folder: string, name: string): string {
  return folder === '/' ? `/${name}` : `${folder}/${name}`;
}

export function isTaskPath(path: string): boolean {
  const segments = segmentsOf(path);
  if (segments.length < 3) return false;
  const name = segments.at(-1)!;
  return segments.at(-2)!.toLowerCase() === TASKS_FOLDER && /\.md$/i.test(name) && name.length > 3;
}

export function isProjectFilePath(path: string): boolean {
  const segments = segmentsOf(path);
  return segments.length >= 3 && segments.at(-1)!.toLowerCase() === PROJECT_FILE_NAME && !isTaskPath(path);
}

/** Whether the index keeps a row for the file at `path`. */
export const isIndexedPath = (path: string) => isTaskPath(path) || isProjectFilePath(path);

/** The key that joins a task to its project: the folder that holds its tasks/ folder, in lower case. */
export const projectKeyOfTask = (taskPath: string) => dirname(dirname(taskPath)).toLowerCase();

export const folderKey = (folderPath: string) => folderPath.toLowerCase();

/** Whether `path` is `folder` or inside it, regardless of case. */
export function isAtOrInside(path: string, folder: string): boolean {
  const a = path.toLowerCase();
  const b = folder.toLowerCase();
  return a === b || a.startsWith(`${b}/`);
}

/** A project folder right in a team folder: where projects were made before the projects folder. */
export interface TopLevelProject {
  folderId: string;
  /** `/Marketing/Spring launch`. */
  path: string;
  name: string;
}

/**
 * The project folders right in the team folder at `rootPath` (`/<Team>/<Project>/project.md`),
 * from a listing of its first two levels: the projects that move into its projects folder once
 * (contracts/tasks-api.md, "The projects folder"). By path.
 */
export function topLevelProjects(
  rootPath: string,
  nodes: ReadonlyArray<{ kind: string; path: string; parentId: string | null }>,
): TopLevelProject[] {
  if (segmentsOf(rootPath).length !== 1) return [];
  const found = new Map<string, TopLevelProject>();
  for (const node of nodes) {
    const segments = segmentsOf(node.path);
    if (node.kind !== 'file' || !node.parentId || segments.length !== 3 || !isProjectFilePath(node.path)) continue;
    if (folderKey(`/${segments[0]}`) !== folderKey(rootPath)) continue;
    found.set(node.parentId, { folderId: node.parentId, path: `/${segments[0]}/${segments[1]}`, name: segments[1]! });
  }
  return [...found.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
