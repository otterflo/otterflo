// Which files are tasks and projects. Framework-free.
//
// - Task files: any Markdown file directly in a folder named tasks/, below a team folder:
//   /Marketing/tasks/MKT-3 Plan.md, /Marketing/Spring launch/tasks/MKT-12 Draft.md.
// - Projects: a folder inside a team folder with a project.md: /Marketing/Spring launch/project.md.
// Names compare regardless of case, like the storage service compares them.
import { PROJECT_FILE_NAME } from './project-file.js';

export const TASKS_FOLDER = 'tasks';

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
