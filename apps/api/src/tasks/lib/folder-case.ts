// The one-time rename of `tasks` and `projects` folders to `Tasks` and `Projects`
// (contracts/tasks-api.md, "The projects folder"): which folders of a team folder it renames.
// Framework-free.
import { PROJECT_FILE_NAME } from './project-file.js';
import { isProjectsFolderName, isTaskPath, isTasksFolderName, PROJECTS_FOLDER, TASKS_FOLDER } from './task-paths.js';

/** A folder to rename, and its new name (only its letter case changes). */
export interface CaseRename {
  nodeId: string;
  path: string;
  name: string;
}

interface Listed {
  id: string;
  kind: string;
  name: string;
  path: string;
  parentId: string | null;
}

/**
 * The folders in the team folder `rootId` whose names become capitalized: its own `tasks` and
 * `projects`, and the `tasks` of each project in it (a folder holding project.md, wherever it is).
 * A `tasks` folder anywhere else is a task folder too, but not the team's nor a project's: it
 * keeps its name. Already capitalized folders are left out. Deepest first, then by path.
 */
export function caseRenames(rootId: string, nodes: readonly Listed[]): CaseRename[] {
  const projects = new Set<string>();
  for (const node of nodes) {
    if (node.kind === 'file' && node.parentId && node.name.toLowerCase() === PROJECT_FILE_NAME && !isTaskPath(node.path)) projects.add(node.parentId);
  }
  const found: CaseRename[] = [];
  for (const node of nodes) {
    if (node.kind !== 'folder' || !node.parentId) continue;
    if (isTasksFolderName(node.name) && node.name !== TASKS_FOLDER && (node.parentId === rootId || projects.has(node.parentId))) {
      found.push({ nodeId: node.id, path: node.path, name: TASKS_FOLDER });
    } else if (isProjectsFolderName(node.name) && node.name !== PROJECTS_FOLDER && node.parentId === rootId) {
      found.push({ nodeId: node.id, path: node.path, name: PROJECTS_FOLDER });
    }
  }
  const depth = (path: string) => path.split('/').length;
  return found.sort((a, b) => depth(b.path) - depth(a.path) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
